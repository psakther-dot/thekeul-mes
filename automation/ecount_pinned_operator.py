"""Administrator-only runner for reviewed MES2612-001 revision 1."""
import argparse
from datetime import datetime
from getpass import getpass
import json
import os
from pathlib import Path
import stat
import subprocess
from uuid import UUID

from ecount_order_approval import OrderApproval, run_one_order
from ecount_order_transport import order_transport
from ecount_pinned_journal import ORDER_ID, REVISION, PinnedJournal
from ecount_pinned_preflight import validate


DIRECTORY = Path("/opt/mes-deploy/ecount-verification")
APPROVAL_ID = UUID("26c2e82c-dd05-4681-bd79-b6a49a6d9754")
RUNNER = "mes_ecount_verification_runner"
ROLE = "mes_ecount_verification_operator"


def load_private(name):
    path = DIRECTORY / name
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), encoding="utf-8") as handle:
        info = os.fstat(handle.fileno())
        if info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o600 or not stat.S_ISREG(info.st_mode):
            raise ValueError("Invalid private file ownership or permissions")
        return json.load(handle)


def connect():
    environment = {
        "PATH": "/usr/bin:/bin",
        "PGHOST": "aws-0-ap-northeast-2.pooler.supabase.com",
        "PGPORT": "5432",
        "PGDATABASE": "postgres",
        "PGUSER": RUNNER + ".fvbqwctakbaqmiwnxodf",
        "PGCONNECT_TIMEOUT": "10",
        "PGSSLMODE": "verify-full",
        "PGSSLROOTCERT": "/root/supabase-ca.crt",
        "PGPASSWORD": getpass("MES DB runner password: "),
    }
    query = (
        "SET ROLE mes_ecount_verification_operator; "
        "SELECT session_user, current_user, "
        "has_table_privilege(current_user,'public.mes_sales_orders','UPDATE');"
    )
    result = subprocess.run(
        ["/usr/bin/psql", "-XAtqw", "-v", "ON_ERROR_STOP=1", "-c", query],
        env=environment, capture_output=True, text=True, timeout=15,
    )
    if result.returncode or result.stdout.strip() != f"{RUNNER}|{ROLE}|f":
        raise RuntimeError("Restricted database login was not verified")
    return environment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--submit-approved-order", action="store_true")
    args = parser.parse_args()
    info = DIRECTORY.lstat()
    if os.geteuid() != 0 or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o700 or not stat.S_ISDIR(info.st_mode):
        raise ValueError("Administrator-only directory required")

    snapshot = load_private("snapshot.json")
    payload = load_private("payload.json")
    digest = validate(snapshot, payload)
    if (DIRECTORY / f"{APPROVAL_ID}.consumed").exists():
        raise ValueError("Order already attempted; do not retry")

    if not args.submit_approved_order:
        connect()
        print(f"PASS: restricted login and offline order preflight {digest}")
        return

    record = load_private("approval.json")
    if (record.get("order_id"), record.get("revision"), record.get("sha256")) != (
        str(ORDER_ID), REVISION, digest,
    ):
        raise ValueError("Approval does not match the reviewed order")
    expires_at = datetime.fromisoformat(record["expires_at"])
    from datetime import timezone
    if expires_at.tzinfo is None or datetime.now(timezone.utc) >= expires_at:
        raise ValueError("Approval has expired")

    actor = UUID(record["admin_id"])
    environment = connect()
    session = getpass("Ecount production session: ")
    transport = order_transport("AC", session)
    journal = PinnedJournal(actor, snapshot["header"], snapshot["lines"], env=environment)
    approval = OrderApproval(APPROVAL_ID, ORDER_ID, REVISION, digest, expires_at)
    outcome = run_one_order(approval, DIRECTORY, ORDER_ID, REVISION, payload, transport,
                            reserve=journal.reserve, finish=journal.finish)
    print(json.dumps(outcome, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit(f"STOP: {type(error).__name__}; check the local attempt record before any action")
