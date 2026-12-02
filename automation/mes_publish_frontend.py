#!/usr/bin/env python3
"""Publish an explicitly approved MES browser bundle without changing Nginx."""

import fcntl
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZipFile


WEB = Path("/var/www/thekeul-mes")
BASE = Path("/opt/mes-deploy")
HEALTH = "https://thekeul-ecount.duckdns.org"


def atomic_write(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fchmod(stream.fileno(), 0o644)
            os.fsync(stream.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def read_bundle(digest):
    path = BASE / "staging/frontend-inbox" / f"{digest}.zip"
    raw = subprocess.check_output(
        ["/usr/sbin/runuser", "-u", "mesautomation", "--", "/usr/bin/head", "-c", "8388609", str(path)],
        timeout=15,
    )
    if len(raw) > 8388608 or hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("Candidate hash does not match the approved bundle")
    with ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) > 500 or sum(entry.file_size for entry in entries) > 64 * 1024 * 1024:
            raise ValueError("Invalid uncompressed bundle size")
        files = {}
        for entry in entries:
            name = entry.filename
            parts = PurePosixPath(name).parts
            if stat.S_ISLNK(entry.external_attr >> 16) or ".." in parts:
                raise ValueError("Unsafe archive entry")
            if name == "assets/" and entry.is_dir():
                continue
            if name not in {"index.html", "mes-config.js"} and not re.fullmatch(r"assets/[A-Za-z0-9_.-]+", name):
                raise ValueError("Unexpected archive entry")
            if name in files or entry.is_dir() or not parts or parts[-1] in {".", ".."}:
                raise ValueError("Unexpected archive entry")
            files[name] = archive.read(entry)
    index = files.pop("index.html")
    files.pop("mes-config.js")
    refs = re.findall(rb'(?:src|href)="\./(assets/[A-Za-z0-9_.-]+)"', index)
    if b'src="./mes-config.js"' not in index or not refs or any(ref.decode() not in files for ref in refs):
        raise ValueError("Invalid MES index or missing assets")
    return index, files


def curl(path):
    return subprocess.check_output(
        ["/usr/bin/curl", "-fsS", "--max-time", "12", HEALTH + path], timeout=15
    )


def publish(digest):
    index, assets = read_bundle(digest)
    active = WEB / "index.html"
    old = active.read_bytes()
    if old == index:
        if any(not (WEB / name).is_file() or (WEB / name).read_bytes() != data for name, data in assets.items()):
            raise ValueError("Published index references an incomplete or different asset set")
        print("NO_CHANGES: frontend already active")
        return
    if not (WEB / "mes-config.js").is_file() or not (WEB / "assets").is_dir():
        raise ValueError("Existing frontend configuration missing")
    for name, data in assets.items():
        path = WEB / name
        if path.is_symlink():
            raise ValueError("Unexpected asset symlink")
        if path.exists():
            if path.read_bytes() != data:
                raise ValueError("Existing asset differs at the same filename")
        else:
            atomic_write(path, data)
    backup = BASE / "backups" / f"frontend-index-{hashlib.sha256(old).hexdigest()}.html"
    if not backup.exists():
        atomic_write(backup, old)
    try:
        atomic_write(active, index)
        if curl("/app/") != index or json.loads(curl("/health")).get("status") != "ok":
            raise RuntimeError("Frontend or relay health check failed")
    except Exception:
        atomic_write(active, old)
        raise
    print(f"FRONTEND_DEPLOYED: {digest}")


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2 or not re.fullmatch(r"[a-f0-9]{64}", sys.argv[1]):
        raise SystemExit("Administrator must select the separately approved bundle digest")
    os.umask(0o077)
    with (BASE / "locks/frontend-deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        publish(sys.argv[1])


if __name__ == "__main__":
    main()
