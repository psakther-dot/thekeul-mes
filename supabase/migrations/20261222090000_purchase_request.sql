-- 구매요청·구매 메뉴(2026-12-22 사용자 선택 시안 A: docs/mockup/purchase-request.html)
-- 흐름: 발주서 조회 팝업에서 품목을 골라 구매요청(요청됨) → 구매 메뉴에서 주문함 표시(주문함) → 물건이 오면 입고(입고됨).
--   - 입고 때 "재고관리에 구매 입고로 기록"을 켜면 맞는 재고 품목(품목코드+단위, 코드 없으면 품목명·규격·단위)에 입고 기록.
--   - "이 발주서 품목에 바로 예약"을 켜면 그 품목이 앞으로 출고될 때 이 재고에서 빠지도록 잡아 둔다(남은 출고 수량까지만).
--   - 덜 들어오면 나머지는 주문함으로 남고, 다 들어오면 입고됨.
-- 요청: 관리자·생산관리·영업(can_plan_work). 주문함·입고·주문 취소: 관리자·생산관리. 요청됨 상태 취소: 요청한 사람도.
-- 기존 표는 바꾸지 않고 표 1개·함수만 더한다. 이카운트로 보내지 않는다.

create table if not exists public.mes_purchase_requests (
    id uuid primary key default gen_random_uuid(),
    order_id uuid references public.orders(id) on delete set null,
    line_id uuid references public.order_lines(id) on delete set null,
    order_no text not null default '',
    line_no integer,
    item_code text,
    item_name text not null check (btrim(item_name) <> '' and length(item_name) <= 200),
    spec text not null default '' check (length(spec) <= 200),
    unit text not null default '' check (length(unit) <= 20),
    qty numeric not null check (qty > 0 and qty < 1000000000),
    need_date date,
    memo text not null default '' check (length(memo) <= 500),
    status text not null default 'requested' check (status in ('requested','ordered','received','cancelled')),
    received_qty numeric not null default 0 check (received_qty >= 0),
    stock_item_id uuid references public.mes_stock_items(id) on delete set null,
    requested_by uuid references auth.users(id),
    requested_at timestamp with time zone not null default now(),
    ordered_by uuid references auth.users(id),
    ordered_at timestamp with time zone,
    received_by uuid references auth.users(id),
    received_at timestamp with time zone,
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_purchase_requests_order_idx on public.mes_purchase_requests(order_id);
create index if not exists mes_purchase_requests_status_idx on public.mes_purchase_requests(status, requested_at desc);

alter table public.mes_purchase_requests enable row level security;
drop policy if exists mes_purchase_requests_read on public.mes_purchase_requests;
create policy mes_purchase_requests_read on public.mes_purchase_requests for select to authenticated using (true);
revoke all on public.mes_purchase_requests from anon, authenticated;
grant select on public.mes_purchase_requests to authenticated;

-- 주문함·입고 처리 권한(관리자·생산관리)
create or replace function public.can_manage_purchase() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and role in ('admin','production')) $$;

-- 구매요청 목록. p_order_id를 주면 그 발주서 것만(발주서 조회 팝업 꼬리표용)
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id,
      'requested_at', r.requested_at, 'requested_by', r.requested_by, 'requester', coalesce(p1.display_name, ''),
      'ordered_at', r.ordered_at, 'orderer', coalesce(p2.display_name, ''),
      'received_at', r.received_at, 'receiver', coalesce(p3.display_name, ''),
      'cancelled_at', r.cancelled_at)
      order by r.requested_at desc), '[]'::jsonb)
    from public.mes_purchase_requests r
    left join public.orders o on o.id = r.order_id
    left join public.profiles p1 on p1.user_id = r.requested_by
    left join public.profiles p2 on p2.user_id = r.ordered_by
    left join public.profiles p3 on p3.user_id = r.received_by
   where auth.uid() is not null and (p_order_id is null or r.order_id = p_order_id)
$$;

-- 구매요청 올리기. p_items = [{line_id, qty, need_date}], p_memo = 공통 메모. 올린 건수를 돌려준다.
create or replace function public.create_mes_purchase_requests(p_order_id uuid, p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders; l public.order_lines; v_lines jsonb; x jsonb; v_qty numeric; v_need date; v_code text; n integer := 0;
begin
  if actor is null or not public.can_plan_work() then raise exception '구매요청할 권한이 없습니다.'; end if;
  select * into o from public.orders where id = p_order_id;
  if not found then raise exception '발주서가 없습니다.'; end if;
  if exists(select from public.mes_order_cancellations where order_id = p_order_id) then raise exception '취소된 발주서는 구매요청할 수 없습니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '구매요청할 품목을 고르세요.'; end if;
  if length(coalesce(p_memo,'')) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  select s.lines into v_lines from public.mes_production_approvals a join public.mes_sales_orders s on s.id = a.sales_order_id where a.production_order_id = p_order_id;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into l from public.order_lines where id = nullif(x->>'line_id','')::uuid and order_id = p_order_id;
    if not found then raise exception '이 발주서의 품목이 아닙니다.'; end if;
    v_qty := nullif(x->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%번 품목: 요청 수량을 확인하세요.', l.line_no; end if;
    v_need := nullif(x->>'need_date','')::date;
    v_code := nullif(btrim(coalesce(v_lines->(l.line_no-1)->>'code','')),'');
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by)
    values (p_order_id, l.id, coalesce(o.order_no,''), l.line_no, v_code, l.item_name, coalesce(l.spec,''), coalesce(l.order_unit,''), v_qty, v_need,
            btrim(coalesce(p_memo,'')), public.mes_stock_match(v_code, l.item_name, l.spec, l.order_unit), actor);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 상태 바꾸기: order(요청됨→주문함), unorder(주문함→요청됨, 입고 전만), cancel(요청됨·입고 전 주문함 → 취소)
create or replace function public.set_mes_purchase_status(p_id uuid, p_action text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if p_action = 'order' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'requested' then raise exception '요청됨 상태만 주문함으로 바꿀 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'ordered', ordered_by = actor, ordered_at = now() where id = p_id;
  elsif p_action = 'unorder' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'ordered' or r.received_qty > 0 then raise exception '입고 전 주문함 상태만 되돌릴 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'requested', ordered_by = null, ordered_at = null where id = p_id;
  elsif p_action = 'cancel' then
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '요청한 사람이나 관리자·생산관리만 취소할 수 있습니다.'; end if;
    elsif r.status = 'ordered' and r.received_qty = 0 then
      if not public.can_manage_purchase() then raise exception '주문한 요청은 관리자·생산관리만 취소할 수 있습니다.'; end if;
    else
      raise exception '입고가 시작된 요청은 취소할 수 없습니다.';
    end if;
    update public.mes_purchase_requests set status = 'cancelled', cancelled_by = actor, cancelled_at = now() where id = p_id;
  else
    raise exception '잘못된 요청입니다.';
  end if;
end;
$$;

-- 입고 처리. p_to_stock: 재고관리에 "구매 입고"로 기록, p_reserve: 이 발주서 품목의 남은 출고분만큼 예약(재고 기록할 때만)
-- 돌려주는 값: {status, received_qty, stock_in, reserved}
create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  if coalesce(p_to_stock, false) then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, p_qty, 'in', '구매 입고', concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer), '구매요청 입고', actor);
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(p_qty, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(p_qty, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;
  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         received_by = actor, received_at = now()
   where id = p_id;
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_item is not null, 'reserved', v_add);
end;
$$;

revoke all on function public.can_manage_purchase() from public, anon;
revoke all on function public.list_mes_purchase_requests(uuid) from public, anon;
revoke all on function public.create_mes_purchase_requests(uuid, jsonb, text) from public, anon;
revoke all on function public.set_mes_purchase_status(uuid, text) from public, anon;
revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean) from public, anon;
grant execute on function public.can_manage_purchase() to authenticated;
grant execute on function public.list_mes_purchase_requests(uuid) to authenticated;
grant execute on function public.create_mes_purchase_requests(uuid, jsonb, text) to authenticated;
grant execute on function public.set_mes_purchase_status(uuid, text) to authenticated;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean) to authenticated;
notify pgrst, 'reload schema';
