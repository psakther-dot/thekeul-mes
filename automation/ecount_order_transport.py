"""Single-request Ecount order transport for the separately approved runner."""

import http.client
import json
import re
from urllib.parse import urlencode


def order_transport(zone, session_id):
    if not isinstance(zone, str) or re.fullmatch(r"[A-Z]{1,3}", zone) is None:
        raise ValueError("Invalid Ecount zone")
    if not isinstance(session_id, str) or not session_id.strip():
        raise ValueError("A production session is required")

    host = f"oapi{zone.lower()}.ecount.com"
    target = "/OAPI/V2/SaleOrder/SaveSaleOrder?" + urlencode({"SESSION_ID": session_id})

    def submit(body):
        connection = http.client.HTTPSConnection(host, timeout=20)
        try:
            connection.request(
                "POST", target, body=body,
                headers={"Content-Type": "application/json; charset=utf-8"},
            )
            response = connection.getresponse()
            if response.status != 200:
                raise RuntimeError(f"Unexpected Ecount HTTP status: {response.status}")
            raw = response.read(1048577)
            if len(raw) > 1048576:
                raise ValueError("Ecount response is too large")
            return json.loads(raw)
        finally:
            connection.close()

    return submit
