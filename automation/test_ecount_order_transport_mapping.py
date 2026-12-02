import unittest
from unittest.mock import patch

from ecount_order_transport import order_transport


class EcountTransportTests(unittest.TestCase):
    def test_posts_exact_bytes_to_configured_production_zone(self):
        with patch("ecount_order_transport.http.client.HTTPSConnection") as make:
            connection = make.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.return_value = b'{"Status":200}'
            self.assertEqual(order_transport("AC", "test +token")(b'{"example":1}'), {"Status": 200})
            make.assert_called_once_with("oapiac.ecount.com", timeout=20)
            connection.request.assert_called_once_with(
                "POST", "/OAPI/V2/SaleOrder/SaveSaleOrder?SESSION_ID=test+%2Btoken",
                body=b'{"example":1}', headers={"Content-Type": "application/json; charset=utf-8"},
            )
            connection.close.assert_called_once()

    def test_redirect_and_timeout_do_not_cause_a_second_request(self):
        for error in (None, TimeoutError):
            with self.subTest(error=error), patch("ecount_order_transport.http.client.HTTPSConnection") as make:
                connection = make.return_value
                connection.getresponse.side_effect = error
                connection.getresponse.return_value.status = 307
                with self.assertRaises((RuntimeError, TimeoutError)):
                    order_transport("AC", "test-session")(b"{}")
                connection.request.assert_called_once()
                connection.close.assert_called_once()

    def test_invalid_zone_is_rejected_without_opening_connection(self):
        with patch("ecount_order_transport.http.client.HTTPSConnection") as make:
            with self.assertRaises(ValueError):
                order_transport("evil.com", "test-session")
            make.assert_not_called()
