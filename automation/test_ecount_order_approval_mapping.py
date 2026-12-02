from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from uuid import uuid4

from ecount_order_approval import OrderApproval, encode_payload, payload_digest, run_one_order


class OneUseApprovalTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.order_id = uuid4()
        self.payload = {"SaleOrderList": [{"BulkDatas": {"PROD_CD": "TEST", "QTY": "1"}}]}
        self.approval = OrderApproval(
            uuid4(), self.order_id, 2, payload_digest(self.payload),
            datetime.now(timezone.utc) + timedelta(minutes=5),
        )

    def test_wrong_order_revision_payload_line_count_or_expiry_is_blocked(self):
        cases = [
            (self.approval, uuid4(), 2, self.payload),
            (self.approval, self.order_id, 3, self.payload),
            (self.approval, self.order_id, 2, {"SaleOrderList": [{"BulkDatas": {"PROD_CD": "OTHER"}}]}),
            (self.approval, self.order_id, 2, {"SaleOrderList": self.payload["SaleOrderList"] * 2}),
            (replace(self.approval, expires_at=datetime.now(timezone.utc)), self.order_id, 2, self.payload),
        ]
        for approval, order_id, revision, payload in cases:
            with self.subTest(order_id=order_id, revision=revision, payload=payload):
                with self.assertRaises(ValueError):
                    approval.consume(self.directory, order_id, revision, payload)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_concurrent_claims_and_later_retry_only_consume_once(self):
        start = Barrier(2, timeout=5)

        def attempt(_):
            start.wait()
            try:
                self.approval.consume(self.directory, self.order_id, 2, self.payload)
                return True
            except FileExistsError:
                return False

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(attempt, range(2))), [False, True])
        with self.assertRaises(FileExistsError):
            self.approval.consume(self.directory, self.order_id, 2, self.payload)
        self.assertEqual(len(list(self.directory.iterdir())), 1)


    def test_runner_sends_exact_approved_bytes_and_records_slip(self):
        calls = []

        def submit(body):
            self.assertTrue((self.directory / f"{self.approval.approval_id}.consumed").is_file())
            calls.append(body)
            return {"Status": 200, "Data": {"SuccessCnt": 1, "FailCnt": 0, "SlipNos": ["TEST-1"]}}

        result = run_one_order(self.approval, self.directory, self.order_id, 2, self.payload, submit)
        self.assertEqual(calls, [encode_payload(self.payload)])
        self.assertEqual(result, {"status": "success", "slip_no": "TEST-1"})
        self.assertEqual(json.loads((self.directory / f"{self.approval.approval_id}.result.json").read_text()), result)

    def test_failure_or_timeout_cannot_trigger_a_second_call(self):
        for status in ("failed", "unknown"):
            with self.subTest(status=status):
                approval = replace(self.approval, approval_id=uuid4())
                calls = []

                def submit(body):
                    calls.append(body)
                    if status == "unknown":
                        raise TimeoutError
                    return {"Status": "200", "Data": {"SuccessCnt": "0", "FailCnt": "1", "SlipNos": None}}

                args = (approval, self.directory, self.order_id, 2, self.payload, submit)
                self.assertEqual(run_one_order(*args), {"status": status})
                with self.assertRaises(FileExistsError):
                    run_one_order(*args)
                self.assertEqual(len(calls), 1)
