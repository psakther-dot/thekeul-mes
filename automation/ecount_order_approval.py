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


def payload_digest(payload):
    canonical = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
        allow_nan=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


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
