"""Exercise a server restart and rollback over localhost in a disposable workspace."""

import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from test_deployment_rehearsal import rehearse_install


APP = """
from fastapi import FastAPI
from mes_orders import router

app = FastAPI()
app.include_router(router)

@app.get('/health')
def health():
    return {'status': 'ok'}
"""

PREVIOUS_RELEASE = """
from fastapi import APIRouter
router = APIRouter()

@router.get('/previous-release')
def previous():
    return {'status': 'restored'}
"""


class RestartTest(unittest.TestCase):
    def test_failed_candidate_check_restores_and_restarts_previous_server(self):
        workspace = Path(self.enterContext(TemporaryDirectory()))
        candidate = workspace / "candidate"
        shutil.copytree("server-candidate", candidate)
        active = workspace / "mes_orders.py"
        active.write_text(PREVIOUS_RELEASE)
        (workspace / "rehearsal_app.py").write_text(APP)

        def start_server():
            listener = socket.socket()
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            try:
                process = subprocess.Popen(
                    [sys.executable, "-B", "-m", "uvicorn", "rehearsal_app:app",
                     "--fd", str(listener.fileno()), "--no-access-log"],
                    cwd=workspace,
                    pass_fds=(listener.fileno(),),
                )
            finally:
                listener.close()
            self.addCleanup(stop_server, process)
            url = f"http://127.0.0.1:{port}"
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and process.poll() is None:
                try:
                    with urlopen(url + "/health", timeout=1) as response:
                        if response.status == 200:
                            return process, url
                except URLError:
                    time.sleep(0.05)
            self.fail("Rehearsal server did not become ready")

        def stop_server(process):
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)

        def check_candidate(_):
            process, url = start_server()
            try:
                request = Request(
                    url + "/mes/orders/send",
                    data=b'{"order_id":"00000000-0000-4000-8000-000000000001","revision":1}',
                    headers={"Content-Type": "application/json"},
                )
                with self.assertRaises(HTTPError) as blocked:
                    urlopen(request, timeout=2)
                with blocked.exception as response:
                    self.assertEqual(response.code, 503)
                    self.assertIn(b"LIVE_SEND_DISABLED", response.read())
                with urlopen(url + "/missing-health-check", timeout=2):
                    self.fail("The simulated health check should fail")
            finally:
                stop_server(process)

        previous, url = start_server()
        with urlopen(url + "/previous-release", timeout=2) as response:
            self.assertIn(b"restored", response.read())
        stop_server(previous)

        with self.assertRaises(HTTPError) as failed:
            rehearse_install(candidate, os.environ["GITHUB_SHA"], active, workspace, check_candidate)
        with failed.exception as response:
            self.assertEqual(response.code, 404)

        _, url = start_server()
        with urlopen(url + "/previous-release", timeout=2) as response:
            self.assertIn(b"restored", response.read())


if __name__ == "__main__":
    unittest.main()
