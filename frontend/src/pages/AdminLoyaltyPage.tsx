import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getErrorMessage } from "../api/client";
import {
  createLoyaltyRule,
  createReward,
  listLoyaltyRules,
  listRewards,
  updateReward,
  type LoyaltyRule,
  type Reward,
  type RewardCreate,
} from "../api/rewards";
import type { FlashMessage } from "../auth/storage";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { StateCard } from "../components/StateCard";
import { Toast } from "../components/Toast";
import { formatVnd } from "../utils/format";
import { createIdempotencyKey } from "../utils/idempotency";

/** "50.000", "50000" -> "50000"; null nếu không phải số dương. */
function parseAmount(text: string): string | null {
  const normalized = text.trim().replace(/[.\s]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized) || Number(normalized) <= 0) return null;
  return normalized;
}

function parseInteger(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= min && value <= max ? value : null;
}

const REWARD_TYPES: { value: RewardCreate["reward_type"]; label: string }[] = [
  { value: "PERCENT", label: "Giảm theo %" },
  { value: "FIXED", label: "Giảm số tiền" },
  { value: "POINTS", label: "Đổi điểm (giá trị theo luật điểm)" },
];

function rewardValueText(reward: Reward): string {
  if (reward.reward_type === "POINTS") return "Đổi điểm";
  if (reward.reward_type === "PERCENT") return `Giảm ${Number(reward.value)}%`;
  return `Giảm ${formatVnd(reward.value ?? "0")}`;
}

/** Luật tích điểm (có phiên bản) và danh sách ưu đãi (quyền LOYALTY_MANAGE). */
export function AdminLoyaltyPage() {
  const [rules, setRules] = useState<LoyaltyRule[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<FlashMessage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [earnText, setEarnText] = useState("10000");
  const [redeemText, setRedeemText] = useState("1000");
  const [maxPercentText, setMaxPercentText] = useState("50");
  const [expireText, setExpireText] = useState("");
  const [ruleError, setRuleError] = useState("");

  const [rewardName, setRewardName] = useState("");
  const [rewardType, setRewardType] = useState<RewardCreate["reward_type"]>("PERCENT");
  const [rewardValue, setRewardValue] = useState("");
  const [minOrderText, setMinOrderText] = useState("0");
  const [maxDiscountText, setMaxDiscountText] = useState("");
  const [rewardError, setRewardError] = useState("");

  const load = useCallback(async () => {
    try {
      const [loadedRules, loadedRewards] = await Promise.all([listLoyaltyRules(), listRewards()]);
      setRules(loadedRules);
      setRewards(loadedRewards);
      const current = loadedRules[0];
      if (current) {
        setEarnText(String(Number(current.earn_amount_per_point)));
        setRedeemText(String(Number(current.redeem_value_per_point)));
        setMaxPercentText(String(current.max_redeem_percent));
        setExpireText(current.points_expire_days ? String(current.points_expire_days) : "");
      }
      setState("ready");
    } catch (loadError) {
      setError(getErrorMessage(loadError));
      setState("error");
    }
  }, []);

  useEffect(() => {
    document.title = "Tích điểm và ưu đãi · NOVA POS";
    void load();
  }, [load]);

  async function run(key: string, action: () => Promise<unknown>, message: string): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    try {
      await action();
      await load();
      setToast({ message, type: "success" });
      return true;
    } catch (actionError) {
      setToast({ message: getErrorMessage(actionError), type: "error" });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveRule(event: FormEvent) {
    event.preventDefault();
    const earn = parseAmount(earnText);
    const redeem = parseAmount(redeemText);
    const maxPercent = parseInteger(maxPercentText, 1, 50);
    const expire = expireText.trim() ? parseInteger(expireText, 1, 3650) : null;
    if (!earn) return setRuleError("Số tiền cho 1 điểm phải lớn hơn 0.");
    if (!redeem) return setRuleError("Giá trị 1 điểm khi đổi phải lớn hơn 0.");
    if (maxPercent === null) return setRuleError("Giảm tối đa từ 1 đến 50% hóa đơn.");
    if (expireText.trim() && expire === null) return setRuleError("Hạn điểm từ 1 đến 3650 ngày, để trống nếu không hết hạn.");
    setRuleError("");
    await run(
      "rule",
      () => createLoyaltyRule({ earn_amount_per_point: earn, redeem_value_per_point: redeem, max_redeem_percent: maxPercent, points_expire_days: expire }, createIdempotencyKey()),
      "Đã lưu luật mới. Đơn thanh toán từ giờ tích điểm theo luật này.",
    );
  }

  async function saveReward(event: FormEvent) {
    event.preventDefault();
    const name = rewardName.trim();
    if (!name) return setRewardError("Nhập tên ưu đãi.");
    const minOrder = minOrderText.trim() === "0" || !minOrderText.trim() ? "0" : parseAmount(minOrderText);
    if (minOrder === null) return setRewardError("Đơn tối thiểu không hợp lệ.");
    const body: RewardCreate = { name, reward_type: rewardType, min_order_amount: minOrder };
    if (rewardType !== "POINTS") {
      // % là số nguyên (dấu chấm ở đây không phải phân cách nghìn).
      const value = rewardType === "PERCENT" ? parseInteger(rewardValue, 1, 100) : parseAmount(rewardValue);
      if (!value) return setRewardError(rewardType === "PERCENT" ? "Nhập % giảm, số nguyên từ 1 đến 100." : "Nhập số tiền giảm.");
      body.value = value;
    }
    if (maxDiscountText.trim()) {
      const maxDiscount = parseAmount(maxDiscountText);
      if (!maxDiscount) return setRewardError("Giảm tối đa không hợp lệ, để trống nếu không giới hạn.");
      body.max_discount = maxDiscount;
    }
    setRewardError("");
    if (await run("reward", () => createReward(body, createIdempotencyKey()), `Đã thêm ưu đãi ${name}.`)) {
      setRewardName("");
      setRewardValue("");
      setMaxDiscountText("");
    }
  }

  const current = rules[0];

  return (
    <AppShell>
      <main className="nova-content">
        <div className="nova-page-toolbar">
          <div className="nova-page-heading">
            <p className="nova-eyebrow">Quản trị · Hội viên</p>
            <h1>Tích điểm và ưu đãi</h1>
            <p>Mỗi lần lưu luật tạo một phiên bản mới; sổ điểm cũ vẫn ghi theo luật lúc tích.</p>
          </div>
        </div>
        {state === "loading" ? <StateCard kind="loading" title="Đang tải" message="Vui lòng chờ trong giây lát." /> : null}
        {state === "error" ? <StateCard kind="error" title="Không thể tải luật điểm và ưu đãi" message={error} onRetry={() => void load()} /> : null}
        {state === "ready" ? (
          <div className="nova-cfg-grid">
            <form className="nova-settings-card" aria-labelledby="nova-rule-title" onSubmit={(event) => void saveRule(event)} noValidate>
              <h2 id="nova-rule-title">Luật tích điểm</h2>
              <p className="nova-readonly-note">
                {current
                  ? `Đang dùng phiên bản ${current.version}: ${formatVnd(current.earn_amount_per_point)} = 1 điểm; 1 điểm đổi ${formatVnd(current.redeem_value_per_point)}; giảm tối đa ${current.max_redeem_percent}% hóa đơn; ${current.points_expire_days ? `điểm hết hạn sau ${current.points_expire_days} ngày` : "điểm không hết hạn"}.`
                  : "Chưa có luật: khách chưa tích được điểm. Lưu luật đầu tiên bên dưới."}
              </p>
              <div className="nova-field">
                <label htmlFor="nova-earn">Số tiền cho 1 điểm (đ)</label>
                <input id="nova-earn" inputMode="numeric" value={earnText} disabled={busy !== null} onChange={(event) => setEarnText(event.target.value)} />
              </div>
              <div className="nova-field">
                <label htmlFor="nova-redeem">Giá trị 1 điểm khi đổi (đ)</label>
                <input id="nova-redeem" inputMode="numeric" value={redeemText} disabled={busy !== null} onChange={(event) => setRedeemText(event.target.value)} />
              </div>
              <div className="nova-field">
                <label htmlFor="nova-max-percent">Giảm tối đa (% hóa đơn, tối đa 50)</label>
                <input id="nova-max-percent" inputMode="numeric" value={maxPercentText} disabled={busy !== null} onChange={(event) => setMaxPercentText(event.target.value)} />
              </div>
              <div className="nova-field">
                <label htmlFor="nova-expire">Điểm hết hạn sau (ngày, để trống nếu không hết hạn)</label>
                <input id="nova-expire" inputMode="numeric" value={expireText} disabled={busy !== null} onChange={(event) => setExpireText(event.target.value)} />
              </div>
              {ruleError ? <div className="nova-alert" role="alert">{ruleError}</div> : null}
              <Button variant="primary" type="submit" accessibleLabel="Lưu luật tích điểm mới" busy={busy === "rule"}>Lưu luật mới</Button>
              {rules.length > 1 ? (
                <details>
                  <summary>Các phiên bản trước ({rules.length - 1})</summary>
                  <ul className="nova-admin-list">
                    {rules.slice(1).map((rule) => (
                      <li key={rule.id} className="nova-cfg-row">
                        <span>Phiên bản {rule.version}: {formatVnd(rule.earn_amount_per_point)} = 1 điểm, 1 điểm = {formatVnd(rule.redeem_value_per_point)}, tối đa {rule.max_redeem_percent}%</span>
                        <span className="nova-readonly-note">{new Date(rule.created_at).toLocaleDateString("vi-VN")}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </form>

            <form className="nova-settings-card" aria-labelledby="nova-reward-title" onSubmit={(event) => void saveReward(event)} noValidate>
              <h2 id="nova-reward-title">Thêm ưu đãi</h2>
              <div className="nova-field">
                <label htmlFor="nova-reward-name">Tên ưu đãi</label>
                <input id="nova-reward-name" value={rewardName} maxLength={255} placeholder="Ví dụ: Giảm 10% hội viên" disabled={busy !== null} onChange={(event) => setRewardName(event.target.value)} />
              </div>
              <div className="nova-field">
                <label htmlFor="nova-reward-type">Loại</label>
                <select id="nova-reward-type" value={rewardType} disabled={busy !== null} onChange={(event) => setRewardType(event.target.value as RewardCreate["reward_type"])}>
                  {REWARD_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                </select>
              </div>
              {rewardType !== "POINTS" ? (
                <div className="nova-field">
                  <label htmlFor="nova-reward-value">{rewardType === "PERCENT" ? "Giảm (%)" : "Giảm (đ)"}</label>
                  <input id="nova-reward-value" inputMode="numeric" value={rewardValue} disabled={busy !== null} onChange={(event) => setRewardValue(event.target.value)} />
                </div>
              ) : null}
              <div className="nova-field">
                <label htmlFor="nova-min-order">Đơn tối thiểu (đ)</label>
                <input id="nova-min-order" inputMode="numeric" value={minOrderText} disabled={busy !== null} onChange={(event) => setMinOrderText(event.target.value)} />
              </div>
              <div className="nova-field">
                <label htmlFor="nova-max-discount">Giảm tối đa (đ, để trống nếu không giới hạn)</label>
                <input id="nova-max-discount" inputMode="numeric" value={maxDiscountText} disabled={busy !== null} onChange={(event) => setMaxDiscountText(event.target.value)} />
              </div>
              {rewardError ? <div className="nova-alert" role="alert">{rewardError}</div> : null}
              <Button variant="primary" type="submit" accessibleLabel="Thêm ưu đãi" busy={busy === "reward"}>Thêm ưu đãi</Button>
            </form>

            <section className="nova-settings-card" aria-labelledby="nova-reward-list-title">
              <h2 id="nova-reward-list-title">Ưu đãi ({rewards.length})</h2>
              {rewards.length === 0 ? <p className="nova-readonly-note">Chưa có ưu đãi nào.</p> : null}
              <ul className="nova-admin-list nova-cfg-cards">
                {rewards.map((reward) => (
                  <li key={reward.id} className="nova-cfg-row">
                    <span className="nova-cfg-title">
                      <strong>{reward.name}</strong>
                      <span>{rewardValueText(reward)}{Number(reward.min_order_amount) > 0 ? ` · đơn từ ${formatVnd(reward.min_order_amount)}` : ""} · đã dùng {reward.used_count}</span>
                      <span className={`nova-status ${reward.is_active ? "nova-status--ready" : "nova-status--critical"}`}>{reward.is_active ? "Đang bật" : "Đã tắt"}</span>
                    </span>
                    <span className="nova-cfg-actions">
                      <Button
                        variant={reward.is_active ? "danger-outline" : "secondary"}
                        type="button"
                        accessibleLabel={`${reward.is_active ? "Tắt" : "Bật"} ưu đãi ${reward.name}`}
                        busy={busy === reward.id}
                        disabled={busy !== null}
                        onClick={() => void run(
                          reward.id,
                          () => updateReward(reward.id, { is_active: !reward.is_active }, createIdempotencyKey()),
                          reward.is_active ? `Đã tắt ưu đãi ${reward.name}.` : `Đã bật ưu đãi ${reward.name}.`,
                        )}
                      >
                        {reward.is_active ? "Tắt" : "Bật"}
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}
      </main>
      {toast ? <Toast {...toast} onClose={() => setToast(null)} /> : null}
    </AppShell>
  );
}
