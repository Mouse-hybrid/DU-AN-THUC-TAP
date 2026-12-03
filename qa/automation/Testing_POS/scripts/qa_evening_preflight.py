"""Public GET-only readiness. No credentials or fixture mutation."""
import hashlib
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request

BASE = "https://staging.novapos.io.vn"
PIN = "b290f803f63a6251cbf7904e74adfff04b9c08f8"
output = Path(sys.argv[1])
output.parent.mkdir(parents=True, exist_ok=True)
r = {"result": "BLOCKED", "phase": 1, "expected_app": PIN,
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
    r["build_before"] = version.get("commit")
    assert version.get("environment") == "staging" and version.get("commit") == PIN, "PIN_MISMATCH"
    r["health"], _ = get("/health")
    r["ready"], _ = get("/ready")
    spec, raw = get("/openapi.json")
    r["openapi_sha256"] = hashlib.sha256(raw).hexdigest()
    r["dashboard_endpoint"] = "/api/v1/dashboard" in spec.get("paths", {})
    queue_fields = spec.get("components", {}).get("schemas", {}).get("KitchenQueueEntryOut", {}).get("properties", {})
    r["queue_fields"] = {k: k in queue_fields for k in ["eta_at", "prep_minutes", "priority", "suggested_start_at", "batch_count"]}
    assert r["dashboard_endpoint"] and all(r["queue_fields"].values()), "DEPLOYED_CONTRACT_MISSING_NEW_FIELDS"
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
