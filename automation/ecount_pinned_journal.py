"""PostgreSQL journal adapter for MES2612-001 revision 1."""

import json
import subprocess
from uuid import UUID


ORDER_ID = UUID("1ac3981d-9fb1-4148-8e12-c8b16006052e")
REVISION = 1


class PinnedJournal:
    def __init__(self, admin_id, header, lines, *, env=None):
        self.env = env
        self.admin_id = str(UUID(str(admin_id)))
        self.header = json.dumps(header, ensure_ascii=False, allow_nan=False)
        self.lines = json.dumps(lines, ensure_ascii=False, allow_nan=False)

    def _call(self, statement, **parameters):
        command = ["psql", "-XAtqw", "-v", "ON_ERROR_STOP=1"]
        for key, value in parameters.items():
            command += ["-v", f"{key}={value}"]
        result = subprocess.run(
            command, input="SET ROLE mes_ecount_verification_operator;\n" + statement,
            text=True, capture_output=True, timeout=10, env=self.env
        )
        if result.returncode or result.stdout.strip() not in ("t", "f"):
            raise RuntimeError("MES journal result unavailable")
        return result.stdout.strip() == "t"

    def reserve(self, order_id, revision):
        if order_id != ORDER_ID or type(revision) is not int or revision != REVISION:
            return False
        return self._call(
            "select mes_ecount_verification_private.reserve(:'admin'::uuid, :'header'::jsonb, :'lines'::jsonb);",
            admin=self.admin_id, header=self.header, lines=self.lines,
        )

    def finish(self, order_id, revision, outcome):
        if order_id != ORDER_ID or type(revision) is not int or revision != REVISION:
            return False
        status = outcome["status"]
        slip = outcome.get("slip_no")
        if slip is None:
            return self._call(
                "select mes_ecount_verification_private.finish(:'status', null);", status=status,
            )
        return self._call(
            "select mes_ecount_verification_private.finish(:'status', :'slip');", status=status, slip=slip,
        )
