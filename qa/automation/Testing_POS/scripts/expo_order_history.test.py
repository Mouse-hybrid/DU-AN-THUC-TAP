import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('expo_order_history.py')

class HistoryTest(unittest.TestCase):
    def test_full_ancestry_finds_older_requests_and_rejects_wrong_parent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args):
                return subprocess.check_output(['git', '-C', tmp, *args], text=True, stderr=subprocess.DEVNULL).strip()
            git('init', '-q'); git('config', 'user.name', 'Local QA'); git('config', 'user.email', 'qa@example.invalid')
            p = root/'qa/automation/Testing_POS/scripts/expo_order_config.json'; p.parent.mkdir(parents=True)
            commits = []
            for i, nonce in enumerate([None, 'QA_EXPO_ORDER_LOCAL_FIRST', 'QA_EXPO_ORDER_LOCAL_SECOND', 'QA_EXPO_ORDER_LOCAL_FIRST']):
                p.write_text(json.dumps(dict(enabled=nonce is not None, mode='EXPO_THREE_GROUP_ORDER_ONLY', app_sha='a'*40, request_id=nonce)))
                git('add', '.'); git('commit', '-qm', f'local config {i}'); commits.append(git('rev-parse', 'HEAD'))
            out=root/'history.json'
            subprocess.run([sys.executable,str(SCRIPT),tmp,commits[-2],commits[-1],str(out)],check=True)
            data=json.loads(out.read_text()); self.assertTrue(data['verified']); self.assertEqual(data['used'],['QA_EXPO_ORDER_LOCAL_FIRST','QA_EXPO_ORDER_LOCAL_SECOND'])
            subprocess.run([sys.executable,str(SCRIPT),tmp,commits[0],commits[-1],str(out)],check=True)
            self.assertFalse(json.loads(out.read_text())['verified'])

if __name__ == '__main__':
    unittest.main()
