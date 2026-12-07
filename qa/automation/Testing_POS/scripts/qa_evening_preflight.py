"""Public GET-only readiness. No credentials or fixture mutation."""
import hashlib
import json
import os
import re
from pathlib import Path
import sys
import urllib.error
import urllib.request

BASE = "https://staging.novapos.io.vn"
APP_CANDIDATES = {"b51b1af234e8e65f7180d8f61accc0d4034fa8e2", "bf2470f03e9cff30e2656553448de266159778bd"}
PIN = None
output = Path(sys.argv[1])
output.parent.mkdir(parents=True, exist_ok=True)
r = {"result": "BLOCKED", "phase": 1, "review_date_vn": "2026-12-07", "expected_app": PIN,
     "qa_sha": os.getenv("GITHUB_SHA"), "ci_run_id": os.getenv("GITHUB_RUN_ID"),
     "ci_attempt": os.getenv("GITHUB_RUN_ATTEMPT"), "authenticated": False,
     "fixture_writes": 0, "requests": []}


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=15) as response:
        body = response.read()
        r["requests"].append({"path": path, "http": response.status})
        return json.loads(body.decode("utf-8")), body


try:
    version, _ = get("/version")
    PIN = version.get("commit")
    r["expected_app"] = PIN
    r["reviewed_app_candidates"] = sorted(APP_CANDIDATES)
    r["build_before"] = PIN
    assert version.get("environment") == "staging" and PIN in APP_CANDIDATES, "PIN_MISMATCH"
    r["health"], _ = get("/health")
    r["ready"], _ = get("/ready")
    assert r["health"].get("status") == "ok", "HEALTH_NOT_OK"
    assert r["ready"].get("status") == "ready" and r["ready"].get("database") == "connected" and r["ready"].get("environment") == "staging", "NOT_READY"
    spec, raw = get("/openapi.json")
    r["openapi_sha256"] = hashlib.sha256(raw).hexdigest()
    r["dashboard_endpoint"] = "/api/v1/dashboard" in spec.get("paths", {})
    queue_fields = spec.get("components", {}).get("schemas", {}).get("KitchenQueueEntryOut", {}).get("properties", {})
    r["queue_fields"] = {k: k in queue_fields for k in ["eta_at", "prep_minutes", "priority", "suggested_start_at", "batch_count"]}
    assert r["dashboard_endpoint"] and all(r["queue_fields"].values()), "DEPLOYED_CONTRACT_MISSING_NEW_FIELDS"
    schemas = spec.get("components", {}).get("schemas", {})
    required = {
        "ExpeditorTableOut": ["table_session_id", "table_code", "top_priority", "oldest_queued_at", "items", "total", "ready_count", "state"],
        "ExpeditorItemOut": ["order_item_id", "order_id", "quantity", "note", "priority", "status"],
        "OrderOut": ["items", "current_version", "table_session_id"],
        "OrderDetailOut": ["items", "current_version", "amount_paid"],
    }
    r["expeditor_contract"] = {name: all(k in schemas.get(name, {}).get("properties", {}) for k in fields) for name, fields in required.items()}
    assert all(r["expeditor_contract"].values()), "EXPO_CONTRACT_NOT_READY"
    r["mutation_payment_proof"] = "GET OrderDetailOut required; OrderOut write receipt does not require amount_paid"
    r["review_scope"] = "READ_ONLY_PR176_DEPLOY_UI456_REVIEW_20261207"
    # Read-only deployed build fingerprint; this is not browser/offline acceptance.
    with urllib.request.urlopen(BASE + "/sw.js", timeout=15) as response:
        worker = response.read()
        r["requests"].append({"path": "/sw.js", "http": response.status})
    r["public_worker_sha256"] = hashlib.sha256(worker).hexdigest()
    r["public_worker_unchanged_vs_20261205"] = r["public_worker_sha256"] == "9bb10760d22073d0b14a60649e0c05a9fab84a81c5a04f72eec8cd1679beb9cc"
    with urllib.request.urlopen(BASE + "/", timeout=15) as response:
        index = response.read()
        r["requests"].append({"path": "/", "http": response.status})
    r["public_index_sha256"] = hashlib.sha256(index).hexdigest()
    asset_paths = sorted(set(re.findall(r"/assets/[A-Za-z0-9._-]+\.(?:js|css)", index.decode("utf-8"))))
    assert 0 < len(asset_paths) <= 8, "UNREVIEWED_ASSET_LIST"
    r["public_assets"] = []
    for path in asset_paths:
        with urllib.request.urlopen(BASE + path, timeout=15) as response:
            body = response.read()
            r["requests"].append({"path": path, "http": response.status})
            r["public_assets"].append({"path": path, "sha256": hashlib.sha256(body).hexdigest()})
    r["pwa_functional_acceptance"] = False
    r["business_test_executed"] = False
    r["fullcase_upgrades"] = 0
    after, _ = get("/version")
    r["build_after"] = after.get("commit")
    r["build_stable"] = r["build_before"] == r["build_after"] == PIN
    assert r["build_stable"], "BUILD_CHANGED"
    r["result"] = "PUBLIC_READINESS_PASSED"
except Exception as e:
    r["error"] = type(e).__name__ + ": " + str(e)[:500]
finally:
    output.write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(r, ensure_ascii=False))
if r["result"] != "PUBLIC_READINESS_PASSED":
    sys.exit(1)

