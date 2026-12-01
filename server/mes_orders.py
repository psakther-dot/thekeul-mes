import json
from pathlib import Path
from datetime import date
from decimal import Decimal
from uuid import UUID

import httpx
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/mes/orders")

BASE = Path("/opt/ecount-proxy")
EC_HOST = "https://sboapiAC.ecount.com"

class OrderRequest(BaseModel):
    order_id: UUID
    revision: int

def config(name):
    return json.loads((BASE / name).read_text())

def txt(value):
    return "" if value is None else str(value)

def date8(value):
    return date.fromisoformat(str(value)).strftime("%Y%m%d")

def integer_amount(value):
    from decimal import ROUND_HALF_UP
    if not value.is_finite():
        raise ValueError("Invalid amount")
    return str(int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP)))

async def rpc(client, sb, name, payload):
    res = await client.post(
        sb["URL"] + "/rest/v1/rpc/" + name,
        headers={"apikey": sb["SECRET_KEY"]},
        json=payload
    )
    res.raise_for_status()
    return res.json()

async def authenticate(client, sb, authorization):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Login required")

    res = await client.get(
        sb["URL"] + "/auth/v1/user",
        headers={
            "apikey": sb["PUBLISHABLE_KEY"],
            "Authorization": authorization
        }
    )

    if res.status_code != 200:
        raise HTTPException(401, "Invalid login")

    user_id = str(UUID(res.json()["id"]))

    res = await client.get(
        sb["URL"] + "/rest/v1/profiles",
        headers={"apikey": sb["SECRET_KEY"]},
        params={
            "select": "role",
            "user_id": "eq." + user_id
        }
    )
    res.raise_for_status()
    profiles = res.json()

    if len(profiles) != 1 or profiles[0]["role"] != "admin":
        raise HTTPException(403, "Admin only")

    return user_id

def build_payload(order):
    h = order["header"]

    if txt(h.get("tax")) != "10":
        raise ValueError("Only VAT 10% supported")

    if txt(h.get("currency")) != "내자":
        raise ValueError("Only domestic orders supported")

    if h.get("project") or h.get("ourContact"):
        raise ValueError("Unverified project or employee mapping")

    due = date8(h["due"]) if h.get("due") else ""
    rows = []

    for line in order["lines"]:
        qty = Decimal(txt(line["qty"]))
        price = Decimal(txt(line["price"]))

        if not qty.is_finite() or not price.is_finite():
            raise ValueError("Invalid quantity or price")

        if qty <= 0 or price < 0:
            raise ValueError("Invalid quantity or price")

        if qty >= Decimal("1e18") or price >= Decimal("1e12"):
            raise ValueError("Quantity or price overflow")

        amount = Decimal(integer_amount(qty * price))
        vat = amount * Decimal("0.1")

        row = {
            "UPLOAD_SER_NO": "1",
            "IO_DATE": date8(h["date"]),
            "CUST": txt(h["customerCode"]),
            "WH_CD": txt(h.get("warehouse") or "1000"),
            "DOC_NO": order["order_no"],
            "TIME_DATE": due,
            "U_MEMO1": txt(h.get("address")),
            "U_MEMO2": txt(h.get("customerContact")),
            "U_MEMO3": txt(h.get("confidential")),
            "U_MEMO4": txt(h.get("freight")),
            "ADD_TXT_01_T": txt(h.get("purchase")),
            "ADD_TXT_02_T": txt(h.get("po")),
            "REF_DES": txt(h.get("remark")),
            "U_TXT1": txt(h.get("special")),
            "PROD_CD": txt(line["code"]),
            "PROD_DES": txt(line["name"]),
            "SIZE_DES": txt(line.get("spec")),
            "ADD_TXT_01": txt(line.get("thickness")),
            "P_AMT1": txt(line.get("weight") or "0"),
            "QTY": format(qty, "f"),
            "PRICE": format(price, "f"),
            "SUPPLY_AMT": integer_amount(amount),
            "VAT_AMT": integer_amount(vat),
            "ITEM_TIME_DATE": (
                date8(line["due"]) if line.get("due") else due
            ),
            "REMARKS": txt(line.get("note"))
        }

        # Validate known API fields without truncating business data.
        for field, limit in {
            "CUST": 30, "WH_CD": 5, "DOC_NO": 30,
            "PROD_CD": 20, "PROD_DES": 100, "SIZE_DES": 100,
            "U_MEMO2": 200, "U_MEMO3": 200, "U_MEMO4": 200,
            "ADD_TXT_01_T": 200, "ADD_TXT_02_T": 200,
            "ADD_TXT_01": 200, "U_TXT1": 2000, "REMARKS": 200
        }.items():
            if len(row[field]) > limit:
                raise ValueError("Field too long: " + field)
        for field in ("CUST", "WH_CD", "PROD_CD"):
            if not row[field].strip():
                raise ValueError("Required field: " + field)

        for field, precision, scale in (
            ("QTY", 28, 10), ("PRICE", 18, 6),
            ("SUPPLY_AMT", 28, 4), ("VAT_AMT", 28, 4),
            ("P_AMT1", 28, 10)
        ):
            value = Decimal(row[field])
            if not value.is_finite():
                raise ValueError("Invalid numeric field: " + field)
            if abs(value) >= Decimal(10) ** (precision - scale):
                raise ValueError("Numeric overflow: " + field)
            if value != value.quantize(Decimal(1).scaleb(-scale)):
                raise ValueError("Excess decimal places: " + field)

        rows.append({"BulkDatas": row})

    if not rows:
        raise ValueError("No order items")

    return {"SaleOrderList": rows}

def classify_ecount_result(body, count):
    unknown = ("unknown", None, "Ecount result requires review")
    if type(count) is not int or count <= 0 or not isinstance(body, dict):
        return unknown
    data = body.get("Data")
    if str(body.get("Status")) != "200" or not isinstance(data, dict):
        return unknown
    success, failed, slips = (data.get(k) for k in ("SuccessCnt", "FailCnt", "SlipNos"))
    if type(success) is not int or type(failed) is not int:
        return unknown
    if success == count and failed == 0 and isinstance(slips, list) and len(slips) == 1:
        if isinstance(slips[0], str) and slips[0].strip():
            return "success", slips, None
    if success == 0 and failed == count and (slips is None or slips == []):
        return "failed", None, "Ecount rejected all items"
    return unknown


@router.post("/send")
async def send_order(
    req: OrderRequest,
    authorization: str | None = Header(default=None)
):
    raise HTTPException(503, "LIVE_SEND_DISABLED")
    sb = config("supabase-config.json")
    ec = config("ecount-test-config.json")

    async with httpx.AsyncClient(timeout=30.0) as client:
        user_id = await authenticate(
            client, sb, authorization
        )

        try:
            order = await rpc(
                client, sb, "begin_ecount_transmission",
                {
                    "p_order_id": str(req.order_id),
                    "p_user_id": user_id,
                    "p_revision": req.revision
                }
            )
        except httpx.HTTPError:
            raise HTTPException(
                409, "Transmission start not confirmed"
            )

        status = "failed"
        slips = None
        error = None
        submitted = False

        try:
            payload = build_payload(order)

            login = await client.post(
                EC_HOST + "/OAPI/V2/OAPILogin",
                json=ec
            )
            login.raise_for_status()
            login_data = login.json()

            if str(login_data.get("Status")) != "200":
                raise ValueError("Ecount login failed")

            session = login_data["Data"]["Datas"]["SESSION_ID"]

            submitted = True

            result = await client.post(
                EC_HOST + "/OAPI/V2/SaleOrder/SaveSaleOrder",
                params={"SESSION_ID": session},
                json=payload
            )

            result.raise_for_status()
            status, slips, error = classify_ecount_result(
                result.json(), len(payload["SaleOrderList"])
            )

        except Exception:
            status = "unknown" if submitted else "failed"
            error = (
                "Transmission outcome requires review"
                if submitted else
                "Validation or login failed before submission"
            )

        try:
            return await rpc(
                client, sb, "finish_ecount_transmission",
                {
                    "p_order_id": str(req.order_id),
                    "p_attempt_count": order["attempt_count"],
                    "p_status": status,
                    "p_slip_nos": slips if isinstance(slips, list) else None,
                    "p_error_message": error
                }
            )
        except Exception:
            raise HTTPException(
                503, "Result not saved. Do not resend."
            )

@router.get("/status")
async def order_status(
    order_id: UUID,
    authorization: str | None = Header(default=None)
):
    sb = config("supabase-config.json")

    async with httpx.AsyncClient(timeout=15.0) as client:
        await authenticate(client, sb, authorization)

        res = await client.get(
            sb["URL"] + "/rest/v1/mes_ecount_transmissions",
            headers={"apikey": sb["SECRET_KEY"]},
            params={
                "select": "order_no,status,environment,attempt_count,slip_nos,sent_at,error_message",
                "order_id": "eq." + str(order_id)
            }
        )
        res.raise_for_status()

        rows = res.json()
        return rows[0] if rows else {"status": "not_sent"}


from typing import Literal
from pydantic import Field

class RecoveryRequest(BaseModel):
    order_id: UUID
    attempt_count: int = Field(ge=1)
    new_status: Literal["success", "failed"]
    slip_no: str | None = Field(default=None, max_length=100)
    reason: str = Field(min_length=10, max_length=2000)
    confirmed: bool = False

@router.post("/recover")
async def recover_order(
    req: RecoveryRequest,
    authorization: str | None = Header(default=None)
):
    if not req.confirmed:
        raise HTTPException(
            400, "Ecount verification required"
        )

    reason = req.reason.strip()
    slip = (req.slip_no or "").strip()

    if len(reason) < 10:
        raise HTTPException(
            400, "Recovery reason required"
        )

    if req.new_status == "success" and not slip:
        raise HTTPException(
            400, "Slip number required"
        )

    if req.new_status == "failed" and slip:
        raise HTTPException(
            400, "Unexpected slip number"
        )

    sb = config("supabase-config.json")

    async with httpx.AsyncClient(timeout=30.0) as client:
        user_id = await authenticate(
            client, sb, authorization
        )

        try:
            return await rpc(
                client,
                sb,
                "recover_ecount_transmission",
                {
                    "p_order_id": str(req.order_id),
                    "p_user_id": user_id,
                    "p_attempt_count": req.attempt_count,
                    "p_new_status": req.new_status,
                    "p_slip_nos": (
                        [slip]
                        if req.new_status == "success"
                        else None
                    ),
                    "p_reason": reason
                }
            )
        except httpx.HTTPStatusError as exc:
            if 400 <= exc.response.status_code < 500:
                raise HTTPException(
                    409, "Recovery rejected; check order status"
                )
            raise HTTPException(
                503, "Recovery outcome not confirmed; refresh status"
            )
        except httpx.RequestError:
            raise HTTPException(
                503, "Recovery outcome not confirmed; refresh status"
            )


@router.post("/simulate")
async def simulate_order(
    req: OrderRequest,
    authorization: str | None = Header(default=None)
):
    sb = config("supabase-config.json")

    async with httpx.AsyncClient(timeout=15.0) as client:
        await authenticate(client, sb, authorization)

        try:
            try:
                res = await client.get(
                    sb["URL"] + "/rest/v1/mes_sales_orders",
                    headers={"apikey": sb["SECRET_KEY"]},
                    params={
                        "select": "id,order_no,header,lines,revision",
                        "id": "eq." + str(req.order_id)
                    }
                )
                res.raise_for_status()
                rows = res.json()
            except (httpx.HTTPError, ValueError):
                raise HTTPException(503, "Order lookup unavailable")
    
            if len(rows) != 1:
                raise HTTPException(404, "Order not found")
    
            order = rows[0]
    
            if order["revision"] != req.revision:
                raise HTTPException(409, "Order changed; reload first")
    
            try:
                valid = await rpc(
                    client, sb, "validate_mes_order_project",
                    {
                        "p_order_id": str(req.order_id),
                        "p_revision": req.revision
                    }
                )
            except httpx.HTTPError:
                raise HTTPException(503, "Project validation unavailable")
    
            if valid is not True:
                raise HTTPException(409, "Invalid project or order revision")
    
            h = order["header"]
            employee_name = txt(h.get("ourContact")).strip()
            employee_code = txt(h.get("ourContactCode")).strip()
    
            if employee_name or employee_code:
                res = await client.get(
                    sb["URL"] + "/rest/v1/ecount_order_master",
                    headers={"apikey": sb["SECRET_KEY"]},
                    params={
                        "select": "code,name",
                        "kind": "eq.employee",
                        "code": "eq." + employee_code,
                        "is_active": "eq.true"
                    }
                )
                res.raise_for_status()
                employees = res.json()
            except (httpx.HTTPError, ValueError):
                raise HTTPException(503, "Employee lookup unavailable")

            if (
                not employee_name or not employee_code
                or len(employees) != 1
                or employees[0]["name"] != employee_name
            ):
                raise HTTPException(409, "Invalid employee")

        simulation_order = {
            **order,
            "header": {
                **h,
                "project": "",
                "ourContact": ""
            }
        }

        try:
            payload = build_payload(simulation_order)
            # Only reached after the existing master-data validation above.
            for name_key, code_key, field, limit in (
                ("project", "projectCode", "PJT_CD", 14),
                ("ourContact", "ourContactCode", "EMP_CD", 30),
            ):
                name = h.get(name_key)
                code = h.get(code_key)
                name = "" if name is None else name
                code = "" if code is None else code
                if not isinstance(name, str) or not isinstance(code, str):
                    raise ValueError("Invalid mapping type")
                if bool(name.strip()) != bool(code.strip()):
                    raise ValueError("Incomplete mapping")
                if code != code.strip() or len(code) > limit:
                    raise ValueError("Invalid mapping code")
                for item in payload["SaleOrderList"]:
                    item["BulkDatas"][field] = code
        except (ValueError, ArithmeticError, KeyError, TypeError):
            raise HTTPException(400, "Order validation failed")

        items = [x["BulkDatas"] for x in payload["SaleOrderList"]]

        supply = sum(int(x["SUPPLY_AMT"]) for x in items)
        vat = sum(int(x["VAT_AMT"]) for x in items)

        return {
            "order_id": str(req.order_id),
            "order_no": order["order_no"],
            "status": "simulated",
            "environment": "simulation",
            "external_sent": False,
            "project_validation": True,
            "project_name": txt(h.get("project")),
            "project_code": txt(h.get("projectCode")),
            "employee_name": employee_name,
            "employee_code": employee_code,
            "external_field_mapping_verified": False,
            "item_count": len(items),
            "supply_amount": supply,
            "vat_amount": vat,
            "total_amount": supply + vat,
            "payload": payload
        }
