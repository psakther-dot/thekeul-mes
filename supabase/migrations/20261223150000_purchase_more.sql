-- 구매 메뉴 추가 기능(2026-12-23 사용자 선택 "A로 전부 진행", 시안 docs/mockup/purchase-more.html)
--  2. 입고를 나눠서 기록: 입고할 때마다 mes_purchase_receipts에 한 줄. [입고 되돌리기]는 가장 마지막 입고만 되돌린다
--     (재고에서도 그 입고로 들어온 양만 빼고, 찜도 그 입고 몫만 푼다). 이미 입고된 요청은 지금까지 입고를 한 줄로 옮겨 둔다.
--  3. 구매처 관리: 구매처 숨기기(active), 거래 기록이 없는 구매처 지우기, 목록에 발주서 수 추가.
--  1. 재고 부족분 구매요청: 발주서 없이 재고 품목으로 바로 구매요청(order_id 없음, 화면에 "재고 보충").
--  4·5·6·7(단가 이력·납품 지연·월별 금액·자재 상태)은 기존 목록 함수 값으로 화면에서 계산한다(DB 변경 없음).
-- 바꾸는 기존 함수: receive_mes_purchase_request(5개 인자, 끝에 입고 기록 한 줄 추가·발주서 없는 요청 메모),
--                   unreceive_mes_purchase_request(전체 → 마지막 입고만), list_mes_purchase_vendors(숨김·발주서 수).
-- 기존 표는 칸만 더한다(mes_purchase_vendors.active). 새 표 1개(mes_purchase_receipts), 새 함수 4개.

create table if not exists public.mes_purchase_receipts (
    id bigint generated always as identity primary key,
    request_id uuid not null references public.mes_purchase_requests(id) on delete cascade,
    qty numeric not null check (qty > 0),
    over_qty numeric not null default 0 check (over_qty >= 0),
    extra_qty numeric not null default 0 check (extra_qty >= 0),
    stocked_qty numeric not null default 0 check (stocked_qty >= 0),
    reserved_qty numeric not null default 0 check (reserved_qty >= 0),
    stock_item_id uuid references public.mes_stock_items(id) on delete set null,
    received_by uuid references auth.users(id),
    received_at timestamp with time zone not null default now()
);
create index if not exists mes_purchase_receipts_req_idx on public.mes_purchase_receipts(request_id, received_at desc, id desc);
alter table public.mes_purchase_receipts enable row level security;
drop policy if exists mes_purchase_receipts_read on public.mes_purchase_receipts;
create policy mes_purchase_receipts_read on public.mes_purchase_receipts for select to authenticated using (true);
revoke all on public.mes_purchase_receipts from anon, authenticated;
grant select on public.mes_purchase_receipts to authenticated;

-- 이미 입고된 요청: 지금까지 입고를 한 줄로(되돌리면 예전처럼 전부 되돌아감)
insert into public.mes_purchase_receipts(request_id, qty, over_qty, extra_qty, stocked_qty, reserved_qty, stock_item_id, received_by, received_at)
select r.id, r.received_qty, greatest(0, r.received_qty - r.qty), r.extra_qty, r.stocked_qty, r.reserved_qty,
       case when r.stocked_qty > 0 then r.stock_item_id end, r.received_by, coalesce(r.received_at, r.ordered_at, r.requested_at)
  from public.mes_purchase_requests r
 where r.received_qty > 0
   and not exists(select from public.mes_purchase_receipts x where x.request_id = r.id);

alter table public.mes_purchase_vendors add column if not exists active boolean not null default true;

create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean, p_extra_to_stock boolean default false) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
  v_over numeric; v_main numeric; v_extra numeric := 0; v_xitem uuid; v_unit text; v_ref text; v_stocked numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  v_over := greatest(0, v_total - r.qty) - greatest(0, r.received_qty - r.qty);
  v_main := p_qty - v_over;
  select * into o from public.orders where id = r.order_id;
  v_ref := coalesce(nullif(concat_ws(' ', nullif(coalesce(o.order_no, r.order_no), ''), o.customer), ''), '재고 보충');

  if coalesce(p_to_stock, false) and v_main > 0 then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, v_main, 'in', '구매 입고', v_ref, '구매요청 입고', actor);
    v_stocked := v_main;
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(v_main, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(v_main, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;

  if coalesce(p_extra_to_stock, false) and v_over > 0 then
    v_xitem := coalesce(v_item, r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_xitem is null then
      v_unit := upper(btrim(coalesce(r.unit, '')));
      if v_unit not in ('M','EA','SET') then
        raise exception '단위가 "%"이라 재고 품목으로 만들 수 없습니다(M·EA·SET만). 남는 수량 재고 넣기를 끄고 입고하세요.', coalesce(r.unit, '');
      end if;
      if nullif(btrim(coalesce(r.item_code, '')), '') is not null and btrim(r.item_code) <> '00073'
         and exists(select from public.mes_stock_items s where upper(s.item_code) = upper(btrim(r.item_code))) then
        raise exception '품목코드 %가 다른 단위로 재고 품목에 있습니다. 품목관리에서 확인하세요.', r.item_code;
      end if;
      insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
      values (case when btrim(coalesce(r.item_code, '')) in ('', '00073') then null else btrim(r.item_code) end,
              r.item_name, coalesce(r.spec, ''), v_unit, '구매품', 0, '구매 입고 남는 수량으로 등록', true, actor)
      returning id into v_xitem;
    else
      update public.mes_stock_items set active = true where id = v_xitem and not active;
    end if;
    if v_item is not null and v_xitem <> v_item then raise exception '주문분과 남는 수량의 재고 품목이 다릅니다.'; end if;
    if r.stock_item_id is not null and r.stocked_qty > 0 and v_xitem <> r.stock_item_id then
      raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
    end if;
    perform 1 from public.mes_stock_items where id = v_xitem for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_xitem, v_over, 'in', '구매 입고', v_ref, '주문보다 더 들어온 수량', actor);
    v_extra := v_over;
    v_stocked := v_stocked + v_over;
    v_item := v_xitem;
  end if;

  -- 한 요청의 재고 품목은 하나(앞 입고와 다른 품목으로 넣으면 되돌리기가 꼬임)
  if v_stocked > 0 and r.stock_item_id is not null and r.stocked_qty > 0 and v_item <> r.stock_item_id then
    raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
  end if;

  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         stocked_qty = stocked_qty + v_stocked, reserved_qty = reserved_qty + v_add, extra_qty = extra_qty + v_extra,
         received_by = actor, received_at = now()
   where id = p_id;
  insert into public.mes_purchase_receipts(request_id, qty, over_qty, extra_qty, stocked_qty, reserved_qty, stock_item_id, received_by)
  values (p_id, p_qty, v_over, v_extra, v_stocked, v_add, case when v_stocked > 0 then v_item end, actor);
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_stocked > 0, 'reserved', v_add, 'extra', v_extra, 'over', v_over);
end;
$$;

-- 입고 되돌리기: 가장 마지막 입고 한 번만. 돌려주는 값 {qty, unstocked, unreserved, left(남은 입고 수)}
create or replace function public.unreceive_mes_purchase_request(p_id uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.mes_purchase_requests; rc public.mes_purchase_receipts; prev public.mes_purchase_receipts;
  o public.orders; v_alloc public.mes_stock_allocations; v_on_hand numeric; v_unres numeric := 0; v_left integer;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 되돌리기 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.received_qty <= 0 or r.status not in ('received','ordered') then raise exception '입고된 요청만 되돌릴 수 있습니다.'; end if;
  select * into rc from public.mes_purchase_receipts where request_id = p_id order by received_at desc, id desc limit 1 for update;
  if not found then raise exception '입고 기록이 없습니다. 관리자에게 알려 주세요.'; end if;
  if rc.stocked_qty > 0 and rc.stock_item_id is not null then
    perform 1 from public.mes_stock_items where id = rc.stock_item_id for update;
    v_on_hand := public.mes_stock_on_hand(rc.stock_item_id);
    if v_on_hand < rc.stocked_qty then
      raise exception '이 입고로 들어온 % 중 일부가 이미 재고에서 나갔습니다(지금 재고 %). 재고관리에서 먼저 확인하세요.', rc.stocked_qty, v_on_hand;
    end if;
    if rc.reserved_qty > 0 and r.line_id is not null then
      select * into v_alloc from public.mes_stock_allocations where line_id = r.line_id and item_id = rc.stock_item_id for update;
      if found and v_alloc.released_at is null then
        v_unres := least(rc.reserved_qty, v_alloc.qty - v_alloc.used_qty);
        if v_unres > 0 then
          if v_alloc.qty - v_unres <= 0 then delete from public.mes_stock_allocations where line_id = r.line_id;
          else update public.mes_stock_allocations set qty = qty - v_unres where line_id = r.line_id; end if;
        end if;
      end if;
    end if;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (rc.stock_item_id, -rc.stocked_qty, 'out', '구매 입고 취소',
            coalesce(nullif(concat_ws(' ', nullif(coalesce(o.order_no, r.order_no), ''), o.customer), ''), '재고 보충'), '구매요청 입고 되돌림', actor);
  end if;
  delete from public.mes_purchase_receipts where id = rc.id;
  select * into prev from public.mes_purchase_receipts where request_id = p_id order by received_at desc, id desc limit 1;
  select count(*) into v_left from public.mes_purchase_receipts where request_id = p_id;
  update public.mes_purchase_requests
     set status = 'ordered', received_qty = greatest(0, received_qty - rc.qty), stocked_qty = greatest(0, stocked_qty - rc.stocked_qty),
         reserved_qty = greatest(0, reserved_qty - rc.reserved_qty), extra_qty = greatest(0, extra_qty - rc.extra_qty),
         received_by = prev.received_by, received_at = prev.received_at
   where id = p_id;
  return jsonb_build_object('qty', rc.qty, 'unstocked', rc.stocked_qty, 'unreserved', v_unres, 'left', v_left);
end;
$$;

-- 입고 기록(한 요청). 화면 "입고 기록" 창
create or replace function public.list_mes_purchase_receipts(p_request_id uuid) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'qty', x.qty, 'over_qty', x.over_qty, 'extra_qty', x.extra_qty,
      'stocked_qty', x.stocked_qty, 'reserved_qty', x.reserved_qty, 'received_at', x.received_at, 'receiver', coalesce(p.display_name, ''))
      order by x.received_at, x.id), '[]'::jsonb)
    from public.mes_purchase_receipts x
    left join public.profiles p on p.user_id = x.received_by
   where auth.uid() is not null and x.request_id = p_request_id
$$;

-- 구매처 목록: 숨김 여부·발주서 수 추가(사용 중 먼저, 최근에 쓴 순)
create or replace function public.list_mes_purchase_vendors() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'cust_cd', v.cust_cd, 'name', v.name, 'contact', v.contact, 'phone', v.phone,
      'fax', v.fax, 'email', v.email, 'memo', v.memo, 'last_at', l.last_at, 'active', v.active, 'po_count', coalesce(l.n, 0))
      order by v.active desc, l.last_at desc nulls last, v.name), '[]'::jsonb)
    from public.mes_purchase_vendors v
    left join (select vendor_id, max(sent_at) last_at, count(*) n from public.mes_purchase_orders group by vendor_id) l on l.vendor_id = v.id
   where auth.uid() is not null
$$;

create or replace function public.set_mes_purchase_vendor_active(p_id uuid, p_active boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  update public.mes_purchase_vendors set active = coalesce(p_active, true), updated_at = now() where id = p_id;
  if not found then raise exception '구매처가 없습니다.'; end if;
end;
$$;

-- 구매처 지우기: 구매발주서·구매요청에 한 번도 안 쓴 곳만(쓴 곳은 숨기기)
create or replace function public.delete_mes_purchase_vendor(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  if exists(select from public.mes_purchase_orders where vendor_id = p_id) or exists(select from public.mes_purchase_requests where vendor_id = p_id) then
    raise exception '구매발주서를 보낸 적이 있는 구매처는 지울 수 없습니다. [숨기기]를 쓰세요.';
  end if;
  delete from public.mes_purchase_vendors where id = p_id;
  if not found then raise exception '구매처가 없습니다.'; end if;
end;
$$;

-- 재고 보충 구매요청(발주서 없이). p_items = [{stock_item_id, qty, need_date}]. 올린 건수를 돌려준다
create or replace function public.create_mes_stock_purchase_requests(p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); x jsonb; s public.mes_stock_items; v_qty numeric; n integer := 0;
begin
  if actor is null or not public.can_plan_work() then raise exception '구매요청할 권한이 없습니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '구매요청할 품목을 고르세요.'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception '한 번에 너무 많습니다.'; end if;
  if length(coalesce(p_memo,'')) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into s from public.mes_stock_items where id = nullif(x->>'stock_item_id','')::uuid;
    if not found then raise exception '재고 품목이 없습니다.'; end if;
    v_qty := nullif(x->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 요청 수량을 확인하세요.', s.item_name; end if;
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by)
    values (null, null, '', null, s.item_code, s.item_name, coalesce(s.spec,''), s.unit, v_qty, nullif(x->>'need_date','')::date,
            btrim(coalesce(p_memo,'')), s.id, actor);
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) from public, anon;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) to authenticated;
revoke all on function public.unreceive_mes_purchase_request(uuid) from public, anon;
grant execute on function public.unreceive_mes_purchase_request(uuid) to authenticated;
revoke all on function public.list_mes_purchase_receipts(uuid) from public, anon;
grant execute on function public.list_mes_purchase_receipts(uuid) to authenticated;
revoke all on function public.list_mes_purchase_vendors() from public, anon;
grant execute on function public.list_mes_purchase_vendors() to authenticated;
revoke all on function public.set_mes_purchase_vendor_active(uuid, boolean) from public, anon;
grant execute on function public.set_mes_purchase_vendor_active(uuid, boolean) to authenticated;
revoke all on function public.delete_mes_purchase_vendor(uuid) from public, anon;
grant execute on function public.delete_mes_purchase_vendor(uuid) to authenticated;
revoke all on function public.create_mes_stock_purchase_requests(jsonb, text) from public, anon;
grant execute on function public.create_mes_stock_purchase_requests(jsonb, text) to authenticated;
notify pgrst, 'reload schema';
