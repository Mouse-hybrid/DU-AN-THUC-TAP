"""Read-only Git ancestry proof for one-time QA activation; no credentials/network."""
import json
from pathlib import Path
import re
import subprocess
import sys

repo, previous, current, output = sys.argv[1:]
result = {"verified": False, "used": []}

def git(*args):
    return subprocess.check_output(["git", "-C", repo, *args], text=True, stderr=subprocess.DEVNULL).strip()

try:
    assert re.fullmatch(r"[a-f0-9]{40}", previous) and re.fullmatch(r"[a-f0-9]{40}", current)
    assert git("rev-parse", current + "^") == previous
    path = "qa/automation/Testing_POS/scripts/expo_order_config.json"
    commits = git("rev-list", previous, "--", path).splitlines()
    for commit in commits:
        config = json.loads(git("show", commit + ":" + path))
        assert isinstance(config.get("enabled"), bool)
        if config["enabled"]:
            assert config["mode"] == "EXPO_THREE_GROUP_ORDER_ONLY"
            assert re.fullmatch(r"QA_EXPO_ORDER_[A-Za-z0-9_]{6,80}", config["request_id"])
            assert re.fullmatch(r"[a-f0-9]{40}", config["app_sha"])
            result["used"].append(config["request_id"])
    result["used"] = sorted(set(result["used"]))
    result["verified"] = True
except (AssertionError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
    result = {"verified": False, "used": []}
Path(output).write_text(json.dumps(result), encoding="utf-8")
