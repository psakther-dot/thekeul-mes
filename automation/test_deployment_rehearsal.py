"""Rehearse candidate installation and rollback in temporary directories."""

import hashlib
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest


SERVER_FILE = "mes_orders.py"
PACKAGE_FILES = (SERVER_FILE, "COMMIT_SHA")


def verify_candidate(candidate, expected_commit):
    if (candidate / "COMMIT_SHA").read_text().strip() != expected_commit:
        raise ValueError("Unexpected candidate commit")

    manifest = (candidate / "SHA256SUMS").read_text().splitlines()
    expected = [
        f"{hashlib.sha256((candidate / name).read_bytes()).hexdigest()}  {name}"
        for name in PACKAGE_FILES
    ]
    if manifest != expected:
        raise ValueError("Candidate checksum mismatch")


def replace_file(source, destination, workspace):
    staged = workspace / "staged.py"
    shutil.copy2(source, staged)
    staged.replace(destination)


def rehearse_install(candidate, expected_commit, active, workspace, health_check):
    verify_candidate(candidate, expected_commit)
    backup = workspace / "backup.py"
    shutil.copy2(active, backup)
    replace_file(candidate / SERVER_FILE, active, workspace)
    try:
        health_check(active)
    except Exception:
        replace_file(backup, active, workspace)
        raise


class DeploymentRehearsalTests(unittest.TestCase):
    def setUp(self):
        self.workspace = Path(self.enterContext(TemporaryDirectory()))
        self.candidate = self.workspace / "candidate"
        shutil.copytree(Path("server-candidate"), self.candidate)
        self.commit = os.environ["GITHUB_SHA"]
        self.active = self.workspace / "active.py"
        self.previous = b"# Previous server release\n"
        self.active.write_bytes(self.previous)

    def test_verified_candidate_is_installed(self):
        def check(active):
            compile(active.read_bytes(), str(active), "exec")

        rehearse_install(self.candidate, self.commit, self.active, self.workspace, check)
        self.assertEqual(self.active.read_bytes(), (self.candidate / SERVER_FILE).read_bytes())
        self.assertEqual((self.workspace / "backup.py").read_bytes(), self.previous)

    def test_failed_health_check_restores_previous_release(self):
        def check(active):
            self.assertEqual(active.read_bytes(), (self.candidate / SERVER_FILE).read_bytes())
            raise RuntimeError("Simulated health check failure")

        with self.assertRaisesRegex(RuntimeError, "Simulated health check failure"):
            rehearse_install(self.candidate, self.commit, self.active, self.workspace, check)
        self.assertEqual(self.active.read_bytes(), self.previous)

    def test_corrupt_candidate_leaves_previous_release_in_place(self):
        (self.candidate / SERVER_FILE).write_text("# Corrupted candidate\n")
        with self.assertRaisesRegex(ValueError, "Candidate checksum mismatch"):
            rehearse_install(self.candidate, self.commit, self.active, self.workspace, None)
        self.assertEqual(self.active.read_bytes(), self.previous)
        self.assertFalse((self.workspace / "backup.py").exists())


if __name__ == "__main__":
    unittest.main()
