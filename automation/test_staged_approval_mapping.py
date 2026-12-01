import hashlib
from pathlib import Path
import os
import subprocess
import tempfile
import unittest


class StagedApprovalTests(unittest.TestCase):
    def test_only_verified_changed_candidate_creates_approval(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            deployment = root / "deploy"
            live = root / "live"
            inbox = deployment / "staging" / "github-inbox"
            approval = deployment / "approval" / "mes-orders-release.sha256"
            for directory in (inbox, approval.parent, deployment / "approved", deployment / "locks", live):
                directory.mkdir(parents=True)

            source = Path(__file__).with_name("mes-approve-staged.sh").read_text()
            source = source.replace('test "$(id -u)" -eq 0', 'test "$(id -u)" -eq ' + str(os.getuid()))
            source = source.replace("/opt/mes-deploy", str(deployment))
            source = source.replace("/opt/ecount-proxy", str(live))
            source = source.replace("runuser -u mesautomation -- ", "")
            script = root / "approve.sh"
            script.write_text(source)

            previous = live / "mes_orders.py"
            candidate_file = b"# verified MES candidate\n"
            digest = hashlib.sha256(candidate_file).hexdigest()
            candidate = inbox / f"{digest}.py"

            def run():
                return subprocess.run(["bash", str(script), digest], capture_output=True, text=True)

            previous.write_bytes(candidate_file)
            candidate.write_bytes(candidate_file)
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("NO_CHANGES", result.stdout)
            self.assertFalse(approval.exists())

            previous.write_bytes(b"# current MES release\n")
            candidate.write_bytes(b"# changed after verification\n")
            self.assertNotEqual(run().returncode, 0)
            self.assertFalse(approval.exists())

            candidate.write_bytes(candidate_file)
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(approval.read_text().strip(), digest)
            self.assertEqual((deployment / "approved" / "mes_orders.py").read_bytes(), candidate_file)
            self.assertIn("already pending", run().stderr)
            self.assertEqual(previous.read_bytes(), b"# current MES release\n")
