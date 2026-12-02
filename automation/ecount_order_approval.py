"""One-use approval primitive for an isolated live-verification runner.

This module does not perform a request. The caller must use a persistent,
administrator-controlled directory and consume approval before any order POST.
"""

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
from uuid import UUID


def encode_payload(payload):
    return json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def payload_digest(payload):
    return hashlib.sha256(encode_payload(payload)).hexdigest()


@dataclass(frozen=True)
class OrderApproval:
    approval_id: UUID
    order_id: UUID
    revision: int
    digest: str
    expires_at: datetime

    def consume(self, directory: Path, order_id: UUID, revision: int, payload):
        if self.expires_at.tzinfo is None or datetime.now(timezone.utc) >= self.expires_at:
            raise ValueError("Approval expired or has no timezone")
        if order_id != self.order_id or type(revision) is not int or revision != self.revision:
            raise ValueError("Order or revision does not match approval")
        if not isinstance(payload, dict) or set(payload) != {"SaleOrderList"}:
            raise ValueError("Expected exactly one order payload")
        lines = payload["SaleOrderList"]
        if not isinstance(lines, list) or len(lines) != 1:
            raise ValueError("Exactly one order line is required")
        line = lines[0]
        if not isinstance(line, dict) or set(line) != {"BulkDatas"}:
            raise ValueError("Invalid order line")
        fields = line["BulkDatas"]
        if not isinstance(fields, dict) or not str(fields.get("PROD_CD") or "").strip():
            raise ValueError("Product code is required")
        if payload_digest(payload) != self.digest:
            raise ValueError("Order payload does not match approval")

        # Exclusive creation is the concurrency gate. A crash after this point
        # leaves the approval consumed, even if no request reached Ecount.
        path = directory / f"{self.approval_id}.consumed"
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as record:
            json.dump({"order_id": str(order_id), "revision": revision, "sha256": self.digest}, record)
            record.flush()
            os.fsync(record.fileno())
        parent = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)


def run_one_order(approval, directory, order_id, revision, payload, submit, *, reserve=None, finish=None):
    """Send the exact approved bytes through a single-attempt transport.

    The caller supplies the transport, which must disable redirects and retries.
    A missing result record after consumption requires reconciliation.
    """
    if (reserve is None) != (finish is None):
        raise ValueError("Reservation and completion must be configured together")

    body = encode_payload(payload)
    approval.consume(directory, order_id, revision, json.loads(body))
    if reserve is not None and reserve(order_id, revision) is not True:
        raise RuntimeError("Production reservation rejected; no order request made")

    outcome = {"status": "unknown"}
    try:
        response = submit(body)
        data = response.get("Data") if isinstance(response, dict) else None
        if str(response.get("Status")) == "200" and isinstance(data, dict):
            success = data.get("SuccessCnt")
            failed = data.get("FailCnt")
            slips = data.get("SlipNos")
            if type(success) in (int, str) and type(failed) in (int, str):
                if (str(success), str(failed)) == ("1", "0") and (
                    isinstance(slips, list) and len(slips) == 1
                    and isinstance(slips[0], str) and slips[0].strip()
                ):
                    outcome = {"status": "success", "slip_no": slips[0]}
                elif (str(success), str(failed)) == ("0", "1") and slips in (None, []):
                    outcome = {"status": "failed"}
    except Exception:
        # The request may have reached Ecount even when no response arrived.
        pass

    result_path = directory / f"{approval.approval_id}.result.json"
    fd = os.open(result_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as result:
        json.dump(outcome, result)
        result.flush()
        os.fsync(result.fileno())
    parent = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)
    if finish is not None and finish(order_id, revision, outcome) is not True:
        raise RuntimeError("Production outcome requires reconciliation; do not resend")
    return outcome
