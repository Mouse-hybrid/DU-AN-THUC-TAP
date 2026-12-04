#!/usr/bin/env bash
# -E để trap ERR (quay lại bản cũ) chạy cả khi lỗi nằm trong hàm.
set -Eeuo pipefail

REPO_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# DEPLOY_TARGET=prod: deploy production (compose.prod.yml) trên cùng server, không seed dữ liệu mẫu.
DEPLOY_TARGET=${DEPLOY_TARGET:-staging}
case ${DEPLOY_TARGET} in
  staging) ENV_NAME=staging; DB_NAME=pos_staging ;;
  prod) ENV_NAME=prod; DB_NAME=pos_prod ;;
  *) echo "DEPLOY_TARGET must be staging or prod"; exit 1 ;;
esac
ENV_FILE="${REPO_DIR}/.env.${ENV_NAME}"
COMPOSE_FILE="${REPO_DIR}/infra/compose/compose.${ENV_NAME}.yml"

if [[ ! -f ${ENV_FILE} ]]; then
  echo "Missing ${ENV_FILE}. Copy .env.${ENV_NAME}.example and set a strong password."
  exit 1
fi

cd "${REPO_DIR}"
COMPOSE=(docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}")

"${COMPOSE[@]}" config --quiet
FE_DIST_DIR="${HOME}/pos-${ENV_NAME}-frontend"
FE_PREV_DIR="${HOME}/pos-${ENV_NAME}-frontend.prev"

# Mạng chung giữa nginx staging (giữ cổng 80/443) và nginx production.
docker network inspect pos_edge > /dev/null 2>&1 || docker network create pos_edge

# Staging có cổng 80 trên máy; production không mở cổng nên hỏi qua nginx của nó.
ready() {
  if [[ ${DEPLOY_TARGET} == prod ]]; then
    "${COMPOSE[@]}" exec -T nginx wget -qO- http://127.0.0.1/ready 2>/dev/null
  else
    curl --fail --silent http://127.0.0.1/ready
  fi
}

# Nhớ image api đang chạy trước khi build đè tên image, để quay lại được nếu bản mới không lên.
# Lần deploy đầu (chưa có container api) thì không có gì để quay lại.
PREV_API_REF=""
PREV_API_ID=""
prev_container=$("${COMPOSE[@]}" ps -q api 2>/dev/null || true)
if [[ -n ${prev_container} ]]; then
  PREV_API_REF=$(docker inspect --format '{{.Config.Image}}' "${prev_container}")
  PREV_API_ID=$(docker inspect --format '{{.Image}}' "${prev_container}")
  echo "Previous api image: ${PREV_API_REF} (${PREV_API_ID:7:12})"
fi

SWAPPED=0
BACKUP_FILE=""
rollback() {
  trap - ERR
  echo "Deploy failed after switching to the new version."
  "${COMPOSE[@]}" logs --tail=100 || true
  if [[ -z ${PREV_API_ID} ]]; then
    echo "No previous api image recorded, nothing to roll back to."
    exit 1
  fi
  echo "Rolling back api to ${PREV_API_ID:7:12} and the previous frontend build..."
  docker tag "${PREV_API_ID}" "${PREV_API_REF}"
  if [[ -d ${FE_PREV_DIR} ]]; then
    find "${FE_DIST_DIR}" -mindepth 1 -delete
    cp -a "${FE_PREV_DIR}/." "${FE_DIST_DIR}/"
  fi
  "${COMPOSE[@]}" up -d --no-build || true
  # reload (không restart): nginx tìm lại IP container api mới; cấu hình lỗi thì giữ cấu hình cũ.
  "${COMPOSE[@]}" exec -T nginx nginx -s reload || true
  for _ in {1..30}; do
    if ready | grep -q '"database":"connected"'; then
      echo "ROLLED BACK: ${DEPLOY_TARGET} runs the previous version again."
      break
    fi
    sleep 2
  done
  # Không tự khôi phục DB: dữ liệu ghi sau lúc backup sẽ mất. Migration thường chỉ thêm cột/bảng
  # nên bản cũ vẫn chạy được; nếu không, khôi phục tay theo docs/runbooks/db-tools.md mục 5.
  if [[ -n ${BACKUP_FILE} ]]; then
    echo "DB was already migrated. Pre-deploy backup: ${BACKUP_FILE}"
  fi
  exit 1
}
trap '[[ ${SWAPPED} == 1 ]] && rollback' ERR

# Gắn commit đang deploy vào image để GET /version trả đúng bản đang chạy.
GIT_COMMIT=$(git -C "${REPO_DIR}" rev-parse HEAD)
BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
export GIT_COMMIT BUILT_AT
"${COMPOSE[@]}" build

echo "Starting db and waiting for its healthcheck before running migrations..."
"${COMPOSE[@]}" up -d --wait db

# Sao lưu trước migration. Lỗi thì dừng deploy: không migrate khi chưa có bản sao.
# Để thư mục con riêng để vòng xoay của workflow "Backup staging DB" không xoá nhầm.
backup_dir="${HOME}/backups/pos-${ENV_NAME}/pre-deploy"
mkdir -p "${backup_dir}"
chmod 700 "${backup_dir}"
BACKUP_FILE="${backup_dir}/${DB_NAME}_$(date -u +%Y%m%dT%H%M%SZ)_${GIT_COMMIT:0:7}.dump"
echo "Backing up ${DB_NAME} to ${BACKUP_FILE}..."
"${COMPOSE[@]}" exec -T db pg_dump -U pos_app -d "${DB_NAME}" --format=custom > "${BACKUP_FILE}"
chmod 600 "${BACKUP_FILE}"
# Đọc lại mục lục: file hỏng thì pg_restore báo lỗi và deploy dừng ở đây.
"${COMPOSE[@]}" exec -T db pg_restore --list < "${BACKUP_FILE}" > /dev/null
echo "Backup OK ($(du -h "${BACKUP_FILE}" | cut -f1))."
# Giữ 10 bản trước deploy mới nhất.
ls -1t "${backup_dir}"/"${DB_NAME}"_*.dump | tail -n +11 | xargs -r rm -f

echo "Running alembic upgrade head against ${DB_NAME}..."
"${COMPOSE[@]}" run --rm api alembic upgrade head

# Dữ liệu mẫu cho QA/FE (menu, bàn, 4 tài khoản test). Script idempotent nên
# chạy mỗi lần deploy được. Không chặn deploy nếu seed lỗi — chỉ cảnh báo.
# Production không bao giờ có dữ liệu mẫu hay tài khoản test.
if [[ ${DEPLOY_TARGET} == staging ]]; then
  echo "Seeding sample data (menu, tables, test accounts)..."
  "${COMPOSE[@]}" run --rm api python scripts/seed_dev_data.py \
    || echo "WARNING: seed_dev_data.py failed — deploy continues, check output above."
fi

# Frontend (React + Vite trong frontend/): build bằng container Node rồi chép
# bản build vào thư mục cố định ngoài checkout, nginx mount thư mục này ở "/".
# Chưa có frontend/package.json thì bỏ qua — nginx tự rơi về backend như cũ.
mkdir -p "${FE_DIST_DIR}"
if [[ -f "${REPO_DIR}/frontend/package.json" ]]; then
  node_major=24
  if [[ -f "${REPO_DIR}/frontend/.nvmrc" ]]; then
    nvmrc=$(tr -d 'v[:space:]' < "${REPO_DIR}/frontend/.nvmrc")
    [[ ${nvmrc%%.*} =~ ^[0-9]+$ ]] && node_major=${nvmrc%%.*}
  fi
  # bookworm-slim (glibc) cho cùng native binding với job `frontend` trong CI
  # (ubuntu), tức đúng bản đã được kiểm ở mỗi PR.
  fe_image="node:${node_major}-bookworm-slim"
  echo "Building frontend with ${fe_image}..."
  # Cache npm để ngoài checkout và giữ qua các lần deploy: gói đã tải thì lần sau
  # không phải tải lại. Lý do: binding native của rolldown/vite là optional
  # dependency — tải lỗi thì npm lặng lẽ bỏ qua (npm/cli#4828), npm ci vẫn "xanh"
  # với thiếu 1 gói và build vỡ "Cannot find native binding" (deploy PR #33:
  # 190 thay vì 191 gói). Thêm vào đó thử lại tối đa 3 lần.
  npm_cache_dir="${HOME}/.cache/pos-${ENV_NAME}-npm"
  mkdir -p "${npm_cache_dir}"
  # Chạy bằng uid/gid của runner để node_modules/dist không bị root sở hữu
  # (actions/checkout lần sau phải xóa được).
  docker run --rm --user "$(id -u):$(id -g)" \
    -e HOME=/tmp -e npm_config_cache=/npm-cache -e VITE_API_BASE_URL=/api/v1 \
    -v "${npm_cache_dir}:/npm-cache" \
    -v "${REPO_DIR}/frontend:/app" -w /app "${fe_image}" \
    sh -c 'for attempt in 1 2 3; do
             npm ci --no-audit --no-fund && npm run build && exit 0
             echo "Frontend build attempt ${attempt} failed, retrying..." >&2
             sleep 5
           done
           exit 1'
  # Giữ bản FE đang chạy để quay lại được.
  rm -rf "${FE_PREV_DIR}"
  cp -a "${FE_DIST_DIR}" "${FE_PREV_DIR}"
  # Từ đây staging bắt đầu đổi sang bản mới: lỗi nào sau dòng này cũng quay lại bản cũ.
  SWAPPED=1
  # Thay nội dung nhưng giữ nguyên thư mục để bind mount của nginx vẫn trỏ đúng.
  find "${FE_DIST_DIR}" -mindepth 1 -delete
  cp -a "${REPO_DIR}/frontend/dist/." "${FE_DIST_DIR}/"
  echo "Frontend deployed to ${FE_DIST_DIR}"
else
  echo "No frontend/package.json yet — skipping frontend build."
fi

# Thư mục chứng chỉ HTTPS và kiểm quyền tên miền (tls-staging.yml): tạo trước bằng user của
# runner, để Docker không tự tạo bằng root khi mount.
mkdir -p "${HOME}/pos-letsencrypt" "${HOME}/pos-acme"

# Production đọc cấu hình nginx từ bản chép ngoài checkout (compose.prod.yml), để deploy staging
# sau đó không đổi cấu hình production đang chạy.
if [[ ${DEPLOY_TARGET} == prod ]]; then
  mkdir -p "${HOME}/pos-prod-nginx"
  rm -rf "${HOME}/pos-prod-nginx/snippets"
  cp -a "${REPO_DIR}/infra/nginx/prod.conf" "${REPO_DIR}/infra/nginx/snippets" "${HOME}/pos-prod-nginx/"
fi

SWAPPED=1
"${COMPOSE[@]}" up -d

# infra/nginx/staging.conf được bind-mount 1 file: git checkout ghi file mới
# (inode mới) nên container đang chạy vẫn thấy bản cũ và `up -d` không tạo lại
# nginx khi compose không đổi. Restart để nginx mount lại + đọc cấu hình mới;
# kiểm tra cú pháp trước, sai thì dừng deploy thay vì để nginx chết.
echo "Validating and reloading nginx config..."
"${COMPOSE[@]}" run --rm --no-deps -T nginx nginx -t
"${COMPOSE[@]}" restart nginx
"${COMPOSE[@]}" ps

echo "Waiting for ${DEPLOY_TARGET} readiness endpoint..."
for attempt in {1..30}; do
  response=$(ready) || response=""
  if [[ -n ${response} ]] && grep -q '"database":"connected"' <<<"${response}"; then
    echo "${DEPLOY_TARGET} is healthy."
    exit 0
  fi
  sleep 2
done

echo "${DEPLOY_TARGET} did not become healthy in time."
rollback
