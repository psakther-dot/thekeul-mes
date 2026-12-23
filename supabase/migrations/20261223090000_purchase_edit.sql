-- 구매요청 수정·삭제(2026-12-23 사용자 선택 시안 A: docs/mockup/purchase-edit.html)
-- 구매 메뉴에서 줄을 체크해 [수정](한 창에서 여러 줄) / [삭제].
--   요청됨: 품목명·규격·단위·수량·필요일·메모 모두 수정, 삭제 가능(관리자·생산관리 또는 요청한 사람)
--   주문함: 구매처에 이미 보낸 것이라 필요일·메모만 수정(관리자·생산관리). 입고 전이면 삭제 가능(구매발주서 목록에서도 빠짐)
--   입고됨: 메모만 수정(관리자·생산관리). 입고가 있으면 삭제 불가 → [입고 되돌리기] 먼저(재고 수량이 꼬이지 않게)
--   취소: 삭제 가능(관리자·생산관리 또는 요청한 사람)
-- 기존 표·함수는 바꾸지 않고 함수 2개만 더한다.

-- p_items = [{id, item_name, spec, unit, qty, need_date, memo}] — 상태가 허락하지 않는 칸은 무시하지 않고 거절한다(값이 그대로면 통과).
create or replace function public.update_mes_purchase_requests(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x jsonb;
  r public.mes_purchase_requests;
  v_name text; v_spec text; v_unit text; v_qty numeric; v_need date; v_memo text;
  n integer := 0;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '고칠 구매요청이 없습니다.'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception '한 번에 너무 많습니다.'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into r from public.mes_purchase_requests where id = nullif(x->>'id','')::uuid for update;
    if not found then raise exception '구매요청이 없습니다(이미 지워졌을 수 있습니다).'; end if;
    v_name := btrim(coalesce(x->>'item_name', r.item_name));
    v_spec := btrim(coalesce(x->>'spec', r.spec));
    v_unit := btrim(coalesce(x->>'unit', r.unit));
    v_qty := coalesce(nullif(x->>'qty','')::numeric, r.qty);
    v_need := case when x ? 'need_date' then nullif(x->>'need_date','')::date else r.need_date end;
    v_memo := btrim(coalesce(x->>'memo', r.memo));
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name = '' then raise exception '품목명을 넣으세요.'; end if;
      if not (v_qty > 0) then raise exception '%: 수량은 0보다 커야 합니다.', v_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty then
        raise exception '%: 주문함 상태는 구매처에 이미 보내서 필요일·메모만 고칠 수 있습니다.', r.item_name; end if;
    elsif r.status = 'received' then
      if not public.can_manage_purchase() then raise exception '%: 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty or v_need is distinct from r.need_date then
        raise exception '%: 입고됨 상태는 메모만 고칠 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 취소된 요청은 고칠 수 없습니다.', r.item_name;
    end if;
    update public.mes_purchase_requests set item_name = v_name, spec = v_spec, unit = v_unit, qty = v_qty, need_date = v_need, memo = v_memo
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 지운 개수를 돌려준다. 하나라도 지울 수 없으면 아무것도 지우지 않는다(화면에서 미리 걸러 보냄).
create or replace function public.delete_mes_purchase_requests(p_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests;
  n integer := 0;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  if cardinality(p_ids) > 500 then raise exception '한 번에 너무 많습니다.'; end if;
  for r in select * from public.mes_purchase_requests where id = any(p_ids) order by id for update loop
    if r.received_qty > 0 then raise exception '%: 입고된 요청은 [입고 되돌리기] 후에 지울 수 있습니다.', r.item_name; end if;
    if r.status in ('requested','cancelled') then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 지울 수 있습니다.', r.item_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 지울 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 지울 수 없는 상태입니다.', r.item_name;
    end if;
  end loop;
  delete from public.mes_purchase_requests where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.update_mes_purchase_requests(jsonb) from public, anon;
revoke all on function public.delete_mes_purchase_requests(uuid[]) from public, anon;
grant execute on function public.update_mes_purchase_requests(jsonb) to authenticated;
grant execute on function public.delete_mes_purchase_requests(uuid[]) to authenticated;
