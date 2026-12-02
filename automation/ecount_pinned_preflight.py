"""Validate a reviewed order and request offline before issuing any live approval."""

import argparse
import json
from pathlib import Path
import re
from uuid import UUID

from ecount_order_approval import payload_digest
from ecount_pinned_journal import ORDER_ID, REVISION


EXPECTED_DIGEST = "df96cdf11f54c2a4bf61e97b4ba9637349b570df905d1f260684219757bd7f73"


def validate(snapshot, payload, *, expected_digest=EXPECTED_DIGEST):
    if UUID(snapshot["id"]) != ORDER_ID or type(snapshot["revision"]) is not int or snapshot["revision"] != REVISION:
        raise ValueError("Reviewed order ID or revision changed")
    if snapshot.get("project_valid") is not True or snapshot.get("attempted") is not False:
        raise ValueError("Project validation or transmission history needs review")
    if not isinstance(expected_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
        raise ValueError("Invalid reviewed digest")
    if payload_digest(payload) != expected_digest:
        raise ValueError("Request differs from reviewed bytes")

    header = snapshot["header"]
    lines = snapshot["lines"]
    if not isinstance(lines, list) or len(lines) != 1:
        raise ValueError("Expected exactly one saved order line")
    line = lines[0]
    rows = payload["SaleOrderList"]
    if not isinstance(rows, list) or len(rows) != 1:
        raise ValueError("Expected exactly one request line")

    fields = {
        "DOC_NO": snapshot["order_no"], "CUST": header["customerCode"],
        "WH_CD": header["warehouse"], "PJT_CD": header["projectCode"],
        "EMP_CD": header["ourContactCode"], "PROD_CD": line["code"],
        "QTY": str(line["qty"]), "PRICE": str(line["price"]),
    }
    if any(rows[0]["BulkDatas"].get(key) != value for key, value in fields.items()):
        raise ValueError("Saved order does not match reviewed request")
    if line.get("unit") != "M":
        raise ValueError("Saved order unit changed")
    return expected_digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("payload", type=Path)
    args = parser.parse_args()
    digest = validate(
        json.loads(args.snapshot.read_text(encoding="utf-8")),
        json.loads(args.payload.read_text(encoding="utf-8")),
    )
    print(f"PASS: offline preflight MES2612-001 revision {REVISION}, SHA-256 {digest}")


if __name__ == "__main__":
    main()
