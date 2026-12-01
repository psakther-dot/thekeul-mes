import ast
import asyncio
import unittest
from unittest.mock import patch
from pathlib import Path
from types import SimpleNamespace
from decimal import Decimal
from datetime import date

class HTTPException(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code
        self.detail = detail

class Response:
    def __init__(self, rows): self.rows = rows
    def raise_for_status(self): pass
    def json(self): return self.rows

class Client:
    def __init__(self, **kwargs): pass
    async def __aenter__(self): return self
    async def __aexit__(self, *args): pass
    async def get(self, url, **kwargs):
        if url.endswith("/mes_sales_orders"): return Response([order])
        if url.endswith("/ecount_order_master"): return Response(employees)
        raise AssertionError("Unexpected network request")

async def authenticate(*args): return "test"
async def rpc(*args): return project_valid
def config(*args): return {"URL":"mock", "SECRET_KEY":"mock"}

source = Path("server/mes_orders.py").read_text(encoding="utf-8")
tree = ast.parse(source)
class MockHTTPError(Exception): pass
ns = dict(globals(), httpx=SimpleNamespace(AsyncClient=Client, HTTPError=MockHTTPError))
for node in tree.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in ("txt","date8","integer_amount","build_payload","simulate_order","send_order","classify_ecount_result"):
        node.decorator_list = []
        node.returns = None
        for arg in node.args.args: arg.annotation = None
        node.args.defaults = []
        exec(compile(ast.Module(body=[node],type_ignores=[]), "<offline>", "exec"), ns)

class ServerMappingTests(unittest.TestCase):
    def setUp(self):
        global order, employees, project_valid
        order = {"order_no":"TEST","revision":1,"header":{"tax":"10","currency":"내자","date":"2026-11-30","customerCode":"TEST","project":"Project","projectCode":"00665","ourContact":"Employee","ourContactCode":"00083"},"lines":[{"qty":"2","price":"100","code":"TEST","name":"Test"}]}
        employees = [{"name":"Employee","code":"00083"}]
        project_valid = True
    def simulate(self):
        return asyncio.run(ns["simulate_order"](SimpleNamespace(order_id="test",revision=1),None))
    def test_valid(self):
        result = self.simulate()
        row = result["payload"]["SaleOrderList"][0]["BulkDatas"]
        self.assertEqual((row["PJT_CD"],row["EMP_CD"]),("00665","00083"))
        self.assertFalse(result["external_sent"])
        self.assertFalse(result["external_field_mapping_verified"])
        self.assertEqual(result["total_amount"],220)
    def test_invalid_project(self):
        global project_valid
        project_valid = False
        with self.assertRaises(HTTPException) as ctx: self.simulate()
        self.assertEqual(ctx.exception.status_code,409)
    def test_invalid_employee(self):
        employees.clear()
        with self.assertRaises(HTTPException) as ctx: self.simulate()
        self.assertEqual(ctx.exception.status_code,409)
    def test_unavailable_lookups(self):
        get = Client.get
        for endpoint, detail in (
            ("/mes_sales_orders", "Order lookup unavailable"),
            ("/ecount_order_master", "Employee lookup unavailable"),
        ):
            async def unavailable(client, url, **kwargs):
                if url.endswith(endpoint):
                    raise MockHTTPError("mock service unavailable")
                return await get(client, url, **kwargs)

            with self.subTest(endpoint=endpoint), patch.object(Client, "get", unavailable):
                with self.assertRaises(HTTPException) as ctx:
                    self.simulate()
                self.assertEqual((ctx.exception.status_code, ctx.exception.detail), (503, detail))

    def test_send_disabled(self):
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(ns["send_order"](None,None))
        self.assertEqual(ctx.exception.status_code,503)
        self.assertEqual(ctx.exception.detail,"LIVE_SEND_DISABLED")

    def test_field_boundaries(self):
        for field, limit in (("code",20),("name",100),("spec",100),("note",200)):
            with self.subTest(field=field):
                order["lines"][0][field] = "A" * limit
                self.simulate()
                order["lines"][0][field] = "A" * (limit+1)
                with self.assertRaises(HTTPException) as ctx: self.simulate()
                self.assertEqual(ctx.exception.status_code,400)
                order["lines"][0][field] = "A"

    def test_required_fields(self):
        for key in ("customerCode","warehouse"):
            with self.subTest(key=key):
                order["header"][key] = " "
                with self.assertRaises(HTTPException) as ctx: self.simulate()
                self.assertEqual(ctx.exception.status_code,400)
                order["header"][key] = "TEST"
        order["lines"][0]["code"] = ""
        with self.assertRaises(HTTPException) as ctx: self.simulate()
        self.assertEqual(ctx.exception.status_code,400)

    def test_numeric_boundaries(self):
        for field, valid, invalid in (
            ("qty","1.0000000001","1.00000000001"),
            ("price","1.000001","1.0000001"),
            ("weight","1.0000000001","NaN"),
            ("qty","1","1000000000000000000"),
            ("price","0","1000000000000"),
            ("qty","1","0"),
            ("price","0","-1"),
        ):
            with self.subTest(field=field, invalid=invalid):
                order["lines"][0][field] = valid
                self.simulate()
                order["lines"][0][field] = invalid
                with self.assertRaises(HTTPException) as ctx: self.simulate()
                self.assertEqual(ctx.exception.status_code,400)
                order["lines"][0][field] = "1"

    def test_response_classification(self):
        classify = ns["classify_ecount_result"]
        for success, failed, slips, expected in (
            (2,0,["20261130-1"],"success"),
            (0,2,None,"failed"),
            (0,2,[],"failed"),
            (1,1,["20261130-1"],"unknown"),
            (2,0,[],"unknown"),
            (2,0,["A","B"],"unknown"),
            (2,0,[" "],"unknown"),
            (True,0,["A"],"unknown"),
            ("2",0,["A"],"unknown"),
            (0,2,["A"],"unknown"),
        ):
            with self.subTest(success=success,failed=failed,slips=slips):
                body = {"Status":"200","Data":{"SuccessCnt":success,"FailCnt":failed,"SlipNos":slips}}
                self.assertEqual(classify(body,2)[0],expected)
        for body in (None, [], {}, {"Status":500}, {"Status":200,"Data":[]}):
            self.assertEqual(classify(body,2)[0],"unknown")
