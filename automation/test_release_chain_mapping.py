import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class ReleaseChainTests(unittest.TestCase):
    def test_staging_approval_release_and_rollback(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            deploy = root / "deploy"
            live = root / "live"
            commands = root / "bin"
            for relative in ("approved", "approval", "backups", "locks", "staging/github-inbox"):
                (deploy / relative).mkdir(parents=True)
            live.mkdir()
            commands.mkdir()

            def stub(name, text):
                path = commands / name
                path.write_text("#!/bin/bash\n" + text)
                path.chmod(0o700)

            stub("systemctl", 'case "$1" in is-active|restart) exit 0;; *) exit 1;; esac\n')
            stub("curl", 'if [ "${FAIL_NEW:-0}" = 1 ] && grep -q "^# next" "$MES_TEST_LIVE"; then exit 22; fi\nprintf \'{"status":"ok"}\\n\'\n')
            env = dict(os.environ, MES_TEST_LIVE=str(live / "mes_orders.py"))

            def run(name, *args, data=None, fail_new=False):
                source = Path(__file__).with_name(f"mes-{name}.sh").read_text()
                source = source.replace("/opt/mes-deploy", str(deploy)).replace("/opt/ecount-proxy", str(live))
                source = source.replace("export PATH=", f"export PATH={commands}:")
                source = source.replace('test "$(id -u)" -eq 0', 'true')
                source = source.replace('test "$(id -un)" = mesautomation', 'true')
                source = source.replace('= 0:600', '= "$(id -u):600"')
                source = source.replace("runuser -u mesautomation -- ", "")
                source = source.replace("-o root -g ecountproxy ", "").replace("sleep 2", "sleep 0")
                script = root / f"{name}.sh"
                script.write_text(source)
                return subprocess.run(["bash", str(script), *args], input=data, capture_output=True,
                                      env=dict(env, FAIL_NEW=str(int(fail_new))), timeout=15)

            active = live / "mes_orders.py"
            previous = b"# previous configuration\n"
            active.write_bytes(previous)
            blocked = run("deploy-release")
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn(b"administrator approval required", blocked.stdout)

            candidate = (b'# next configuration\n@router.post("/send")\n'
                         b'async def send_order():\n    raise HTTPException(503, "LIVE_SEND_DISABLED")\n')
            digest = hashlib.sha256(candidate).hexdigest()
            staged = run("stage-candidate", data=digest.encode() + b"\n" + candidate)
            self.assertEqual(staged.returncode, 0, staged.stderr)
            self.assertIn(digest.encode(), staged.stdout)
            self.assertEqual(active.read_bytes(), previous)

            approval_flag = deploy / "approval" / "mes-orders-release.sha256"
            approved = run("approve-staged", digest)
            self.assertEqual(approved.returncode, 0, approved.stderr)
            self.assertEqual(approval_flag.read_text().strip(), digest)

            rolled_back = run("deploy-release", fail_new=True)
            self.assertNotEqual(rolled_back.returncode, 0)
            self.assertIn(b"ROLLED_BACK:", rolled_back.stderr)
            self.assertEqual(active.read_bytes(), previous)
            self.assertFalse(approval_flag.exists())

            approved = run("approve-staged", digest)
            self.assertEqual(approved.returncode, 0, approved.stderr)
            released = run("deploy-release")
            self.assertEqual(released.returncode, 0, released.stderr)
            self.assertIn(b"DEPLOYED: " + digest.encode(), released.stdout)
            self.assertEqual(active.read_bytes(), candidate)
            self.assertFalse(approval_flag.exists())
            self.assertTrue(any(p.read_bytes() == previous for p in (deploy / "backups").glob("*/mes_orders.py")))
