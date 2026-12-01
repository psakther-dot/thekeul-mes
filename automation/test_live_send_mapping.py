import ast
import unittest
from pathlib import Path


SERVER_FILE = Path(__file__).resolve().parents[1] / "server" / "mes_orders.py"


class LiveSendGuardTests(unittest.TestCase):
    def test_send_route_blocks_before_reading_config_or_starting_a_request(self):
        module = ast.parse(SERVER_FILE.read_text(encoding="utf-8"))
        route = next(
            node
            for node in module.body
            if isinstance(node, ast.AsyncFunctionDef) and node.name == "send_order"
        )
        expected_route = ast.parse('@router.post("/send")\nasync def f(): pass').body[0]
        self.assertIn(
            ast.dump(expected_route.decorator_list[0]),
            [ast.dump(decorator) for decorator in route.decorator_list],
        )
        body = route.body[1:] if ast.get_docstring(route) is not None else route.body
        expected_guard = ast.parse('raise HTTPException(503, "LIVE_SEND_DISABLED")').body[0]
        self.assertEqual(ast.dump(body[0]), ast.dump(expected_guard))
