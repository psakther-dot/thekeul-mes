-- 제작외주를 구매요청으로(2026-12-27, 시안 docs/mockup/outsource.html A)
-- 구매요청에 구분(buy 구매 / make 제작외주)과 맡길 업체를 더한다. 이미 있는 요청은 모두 '구매'로 남는다.
-- 제작외주는 재고 품목을 미리 잡지 않는다. 구매발주서·입고는 지금 함수 그대로 쓴다. 이카운트로는 보내지 않는다.
-- 20261227093000_user_accounts 뒤에 적용한다. 두 번 실행해도 안전하다.
alter table public.mes_purchase_requests add column if not exists kind text not null default 'buy';
alter table public.mes_purchase_requests add column if not exists make_vendor text not null default '';
alter table public.mes_purchase_requests drop constraint if exists mes_purchase_requests_kind_check;
alter table public.mes_purchase_requests add constraint mes_purchase_requests_kind_check check (kind in ('buy','make') and length(make_vendor) <= 100);

-- 목록: 구분·맡길 업체 추가
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''), 'site_address', coalesce(o.site_address, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id, 'kind', r.kind, 'make_vendor', r.make_vendor, 'unit_price', r.unit_price,
      'po_id', r.po_id, 'po_no', po.po_no, 'vendor_id', r.vendor_id, 'vendor_name', coalesce(po.vendor_name, v.name),
      'last_vendor_id', lv.vendor_id,
      'requested_at', r.requested_at, 'requested_by', r.requested_by, 'requester', coalesce(p1.display_name, ''),
      'ordered_at', r.ordered_at, 'orderer', coalesce(p2.display_name, ''),
      'received_at', r.received_at, 'receiver', coalesce(p3.display_name, ''),
      'cancelled_at', r.cancelled_at)
      order by r.requested_at desc), '[]'::jsonb)
    from public.mes_purchase_requests r
    left join public.orders o on o.id = r.order_id
    left join public.mes_purchase_orders po on po.id = r.po_id
    left join public.mes_purchase_vendors v on v.id = r.vendor_id
    left join lateral (
      select x.vendor_id from public.mes_purchase_requests x
       where x.vendor_id is not null and x.id <> r.id
         and (case when coalesce(nullif(btrim(r.item_code),''),'00073') <> '00073' then upper(x.item_code) = upper(r.item_code)
                   else lower(btrim(x.item_name)) = lower(btrim(r.item_name)) and lower(btrim(x.spec)) = lower(btrim(r.spec)) end)
       order by x.ordered_at desc nulls last limit 1) lv on true
    left join public.profiles p1 on p1.user_id = r.requested_by
    left join public.profiles p2 on p2.user_id = r.ordered_by
    left join public.profiles p3 on p3.user_id = r.received_by
   where auth.uid() is not null and (p_order_id is null or r.order_id = p_order_id)
$$;

-- 요청 올리기: 품목마다 kind·make_vendor(없으면 구매)
create or replace function public.create_mes_purchase_requests(p_order_id uuid, p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders; l public.order_lines; v_lines jsonb; x jsonb; v_qty numeric; v_need date; v_code text; v_kind text; v_maker text; n integer := 0;
begin
  if actor is null or not public.has_mes_perm('purchase.request') then raise exception '구매요청할 권한이 없습니다.'; end if;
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
    v_kind := coalesce(nullif(x->>'kind',''), 'buy');
    if v_kind not in ('buy','make') then raise exception '구매인지 제작외주인지 고르세요.'; end if;
    v_maker := case when v_kind = 'make' then btrim(coalesce(x->>'make_vendor','')) else '' end;
    if length(v_maker) > 100 then raise exception '맡길 업체는 100자까지입니다.'; end if;
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by, kind, make_vendor)
    values (p_order_id, l.id, coalesce(o.order_no,''), l.line_no, v_code, l.item_name, coalesce(l.spec,''), coalesce(l.order_unit,''), v_qty, v_need,
            btrim(coalesce(p_memo,'')), case when v_kind = 'make' then null else public.mes_stock_match(v_code, l.item_name, l.spec, l.order_unit) end, actor, v_kind, v_maker);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 고치기: 구분·맡길 업체 추가(입고됨은 그대로 메모만)
create or replace function public.update_mes_purchase_requests(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x jsonb;
  r public.mes_purchase_requests;
  v_name text; v_spec text; v_unit text; v_qty numeric; v_need date; v_memo text; v_kind text; v_maker text;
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
    v_kind := coalesce(nullif(x->>'kind',''), r.kind);
    if v_kind not in ('buy','make') then raise exception '구매인지 제작외주인지 고르세요.'; end if;
    v_maker := case when v_kind = 'make' then btrim(coalesce(x->>'make_vendor', r.make_vendor)) else '' end;
    if length(v_maker) > 100 then raise exception '맡길 업체는 100자까지입니다.'; end if;
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name = '' then raise exception '품목명을 넣으세요.'; end if;
      if not (v_qty > 0) then raise exception '%: 수량은 0보다 커야 합니다.', v_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty then
        raise exception '%: 주문함 상태는 구매처에 이미 보내서 필요일·메모·구분만 고칠 수 있습니다.', r.item_name; end if;
    elsif r.status = 'received' then
      if not public.can_manage_purchase() then raise exception '%: 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty or v_need is distinct from r.need_date or v_kind <> r.kind or v_maker <> r.make_vendor then
        raise exception '%: 입고됨 상태는 메모만 고칠 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 취소된 요청은 고칠 수 없습니다.', r.item_name;
    end if;
    update public.mes_purchase_requests set item_name = v_name, spec = v_spec, unit = v_unit, qty = v_qty, need_date = v_need, memo = v_memo, kind = v_kind, make_vendor = v_maker,
        -- 구분을 바꾸면 입고할 재고 품목도 맞춘다(이미 입고한 것은 되돌리기에 쓰므로 그대로)
        stock_item_id = case when v_kind = r.kind or r.received_qty > 0 then r.stock_item_id
                             when v_kind = 'make' then null
                             else public.mes_stock_match(r.item_code, v_name, v_spec, v_unit) end
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.list_mes_purchase_requests(uuid), public.create_mes_purchase_requests(uuid, jsonb, text), public.update_mes_purchase_requests(jsonb) from public, anon;
grant execute on function public.list_mes_purchase_requests(uuid), public.create_mes_purchase_requests(uuid, jsonb, text), public.update_mes_purchase_requests(jsonb) to authenticated;
