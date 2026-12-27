-- 판매 넘기기(2026-12-27, 시안 docs/mockup/sales-handoff.html A)
-- 출고완료된 것을 이카운트 판매입력 [웹자료올리기]에 붙여 넣을 자료로 내보내고, 넘겼는지 기록한다.
-- 이카운트로 보내는 기능은 없다(사람이 붙여 넣는다). 20261227093000_user_accounts 뒤에 적용. 두 번 실행해도 안전하다.
-- 판매 1건 = 출고요청 1건 안의 발주서 1건. 나눠 출고하면 이번에 나간 수량만.

create table if not exists public.mes_sales_handoffs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.dispatch_requests(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (status in ('exported','done')),
  snapshot jsonb not null,               -- 넘길 때 품목별 수량 {line_id: qty}. 뒤에 출고가 바뀌었는지 비교
  export_count integer not null default 0,
  exported_at timestamptz, exported_by uuid,
  done_at timestamptz, done_by uuid,
  unique (request_id, order_id)
);
alter table public.mes_sales_handoffs add column if not exists amount numeric;  -- 넘길 때 공급가액 합계. 뒤에 단가가 바뀌었는지 비교
alter table public.mes_sales_handoffs enable row level security;
revoke all on public.mes_sales_handoffs from public, anon, authenticated;

-- 원래 주문서의 이카운트 전표 번호(일자 "2026/12/24 - 6"의 6). 발주서 등록 PDF에 찍혀 있으면 header.slipNo로 들어오고, 없으면 여기에 적는다
create table if not exists public.mes_sales_slips (
  order_id uuid primary key references public.orders(id) on delete cascade,
  slip_date date not null, slip_no integer not null check (slip_no between 1 and 99999),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.mes_sales_slips enable row level security;
revoke all on public.mes_sales_slips from public, anon, authenticated;

-- 권한 이름에 '판매 넘기기' 추가(src/perms.ts와 같아야 함)
create or replace function public.mes_perm_codes() returns text[]
    language sql immutable
    set search_path to ''
    as $$ select array[
  'order.view','order.price','order.create','order.edit','order.instruct',
  'work.view','work.done','work.print',
  'dispatch.view','dispatch.request','dispatch.handle','dispatch.invoice','dispatch.stats','dispatch.sales',
  'finish.view','finish.move',
  'purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats',
  'stock.view','stock.move','stock.items',
  'dash.view','cal.view','admin.delete'] $$;

create or replace function public.mes_role_perms(p_role text, p_handler boolean) returns text[]
    language sql immutable
    set search_path to ''
    as $$
  select case p_role
    when 'admin' then public.mes_perm_codes()
    when 'sales' then array['order.view','order.price','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.request','dispatch.invoice','dispatch.stats','dispatch.sales','finish.view','purchase.view','purchase.request','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'production' then array['order.view','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.invoice','dispatch.stats','finish.view','finish.move','purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'worker' then array['order.view','work.view','work.print','dispatch.view','dispatch.invoice','finish.view','dash.view','cal.view']
    else '{}'::text[] end
  || case when p_handler and p_role in ('sales','production','worker') then array['work.done','dispatch.handle','finish.move'] else '{}'::text[] end
$$;

-- 금액이 나오므로 발주서 금액 보기 권한도 있어야 한다
create or replace function public.can_handoff_sales() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.sales') and public.has_mes_perm('order.price') $$;

-- 지금 출고완료된 품목별 수량. 출고완료가 아니면 빈 값
create or replace function public.mes_sales_snapshot(p_request uuid, p_order uuid) returns jsonb
    language sql stable security definer set search_path to ''
    as $$
  select coalesce(jsonb_object_agg(i.line_id::text, trim_scale(i.qty)), '{}'::jsonb)
    from public.dispatch_request_items i
    join public.dispatch_requests d on d.id = i.request_id and d.status = 'dispatched'
    join public.order_lines l on l.id = i.line_id and l.order_id = p_order
   where i.request_id = p_request
$$;

-- 지금 단가로 계산한 이번 출고 공급가액
create or replace function public.mes_sales_amount(p_request uuid, p_order uuid) returns numeric
    language sql stable security definer set search_path to ''
    as $$
  select coalesce(sum(round(i.qty * coalesce(p.unit_price,0))), 0) from public.dispatch_request_items i
    join public.order_lines l on l.id = i.line_id and l.order_id = p_order left join public.line_prices p on p.line_id = l.id where i.request_id = p_request
$$;

create or replace function public.list_mes_sales_handoffs() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare v_start date;
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다(발주서 금액 보기도 켜야 합니다).'; end if;
  select nullif(value->>'start','')::date into v_start from public.mes_ui_settings where key = 'sales_handoff';
  return coalesce((
    with sale as (
      select d.id as request_id, l.order_id, d.dispatched_at, d.method, d.parcel_type
        from public.dispatch_requests d
        join public.dispatch_request_items i on i.request_id = d.id
        join public.order_lines l on l.id = i.line_id
       where d.status = 'dispatched'
       group by d.id, l.order_id
    ), numbered as (
      select s.*, row_number() over w as part, count(*) over (partition by s.order_id) as parts
        from sale s window w as (partition by s.order_id order by s.dispatched_at, s.request_id)
    ), pick as (
      select n.request_id, n.order_id, n.dispatched_at, n.method, n.parcel_type, n.part, n.parts from numbered n
       where v_start is null or (n.dispatched_at at time zone 'Asia/Seoul')::date >= v_start
          or exists(select from public.mes_sales_handoffs h where h.request_id = n.request_id and h.order_id = n.order_id)
      union all  -- 넘긴 뒤 출고완료를 되돌렸거나 품목이 빠진 것
      select h.request_id, h.order_id, null, d.method, d.parcel_type, 0, 0
        from public.mes_sales_handoffs h join public.dispatch_requests d on d.id = h.request_id
       where not exists(select from sale s where s.request_id = h.request_id and s.order_id = h.order_id)
    )
    select jsonb_agg(jsonb_build_object(
        'request_id', p.request_id, 'order_id', p.order_id, 'dispatched_at', p.dispatched_at, 'method', p.method, 'parcel_type', p.parcel_type,
        'part', p.part, 'parts', p.parts,
        'order_no', o.order_no, 'customer', o.customer, 'project', o.project, 'our_contact', o.our_contact, 'order_remark', o.order_remark,
        'freight_terms', o.freight_terms, 'site_address', o.site_address,
        'customer_code', coalesce(src.header->>'customerCode',''), 'project_code', coalesce(src.header->>'projectCode',''), 'ecount_no', coalesce(src.header->>'number',''),
        'slip_date', coalesce(sl.slip_date::text, op.slip_date::text, src.header->>'date', ''), 'slip_no', coalesce(sl.slip_no::text, op.slip_no::text, src.header->>'slipNo', ''),
        'status', h.status, 'export_count', coalesce(h.export_count,0), 'exported_at', h.exported_at, 'exporter', coalesce(e.display_name,''),
        'done_at', h.done_at, 'doner', coalesce(f.display_name,''),
        'changed', h.id is not null and (h.snapshot <> public.mes_sales_snapshot(p.request_id, p.order_id) or (h.status = 'done' and h.amount is distinct from public.mes_sales_amount(p.request_id, p.order_id))),
        'snapshot', h.snapshot,
        'lines', coalesce((select jsonb_agg(jsonb_build_object('line_id', l.id, 'line_no', l.line_no, 'code', btrim(coalesce(src.lines->(l.line_no-1)->>'code','')),
              'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'order_qty', l.order_qty, 'note', coalesce(l.item_note,''),
              'qty', coalesce(i.qty, l.order_qty), 'unit_price', lp.unit_price, 'amount', lp.amount) order by l.line_no)
            from public.order_lines l
            left join public.dispatch_request_items i on i.request_id = p.request_id and i.line_id = l.id
            left join public.line_prices lp on lp.line_id = l.id
           where l.order_id = p.order_id and p.part > 0
             -- 이번에 나간 품목 + 운송 방법 표시 품목(대신-착불택배 등)은 그 발주서의 첫 판매에 한 번만
             and (i.line_id is not null or (p.part = 1 and regexp_replace(l.item_name,'\s','','g') ~ '^대신-?(현불|착불)(택배|화물)$'
                  and not exists(select from public.dispatch_request_items i2 join public.dispatch_requests d2 on d2.id = i2.request_id and d2.status = 'dispatched' where i2.line_id = l.id)))
          ), '[]'::jsonb)
      ) order by p.dispatched_at desc nulls first, o.order_no)
      from pick p
      join public.orders o on o.id = p.order_id
      left join public.mes_sales_handoffs h on h.request_id = p.request_id and h.order_id = p.order_id
      left join public.mes_sales_slips sl on sl.order_id = p.order_id
      left join public.profiles e on e.user_id = h.exported_by
      left join public.profiles f on f.user_id = h.done_by
      left join lateral (select s.id, s.header, s.lines from public.mes_production_approvals a join public.mes_sales_orders s on s.id = a.sales_order_id
                          where a.production_order_id = p.order_id limit 1) src on true
      left join public.mes_order_prices op on op.sales_order_id = src.id
  ), '[]'::jsonb);
end;
$$;

-- p_action: export(자료 받음) / done(이카운트에 넣음) / undo(넘김 취소) / accept(출고가 바뀐 것을 이카운트에서도 고침)
create or replace function public.mark_mes_sales_handoffs(p_action text, p_keys jsonb) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare actor uuid := auth.uid(); k record; h public.mes_sales_handoffs; v_no text; v_now jsonb; n integer := 0;
begin
  if actor is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다(발주서 금액 보기도 켜야 합니다).'; end if;
  if p_action is null or p_action not in ('export','done','undo','accept') then raise exception '잘못된 요청입니다.'; end if;
  if jsonb_typeof(p_keys) is distinct from 'array' or jsonb_array_length(p_keys) not between 1 and 500 then raise exception '넘길 출고를 고르세요(한 번에 500건까지).'; end if;
  for k in select distinct (x->>'request_id')::uuid as r, (x->>'order_id')::uuid as o from jsonb_array_elements(p_keys) x order by 1, 2 loop
    perform 1 from public.dispatch_requests where id = k.r for update;
    if not found then raise exception '출고요청을 찾을 수 없습니다. 새로고침하세요.'; end if;
    select order_no into v_no from public.orders where id = k.o;
    v_now := public.mes_sales_snapshot(k.r, k.o);
    select * into h from public.mes_sales_handoffs where request_id = k.r and order_id = k.o for update;
    if p_action in ('export','done') then
      if v_now = '{}'::jsonb then raise exception '%: 출고완료 상태가 아닙니다. 새로고침하세요.', v_no; end if;
      if h.id is not null and h.snapshot <> v_now then raise exception '%: 넘긴 뒤 출고가 바뀌었습니다. 이카운트를 먼저 고치고 [고쳤음]을 누르세요.', v_no; end if;
    elsif h.id is null then raise exception '%: 넘긴 기록이 없습니다. 새로고침하세요.', v_no;
    end if;
    if p_action = 'export' then
      insert into public.mes_sales_handoffs(request_id, order_id, status, snapshot, export_count, exported_at, exported_by) values (k.r, k.o, 'exported', v_now, 1, now(), actor)
      on conflict (request_id, order_id) do update set export_count = public.mes_sales_handoffs.export_count + 1, exported_at = now(), exported_by = actor;
    elsif p_action = 'done' then
      insert into public.mes_sales_handoffs(request_id, order_id, status, snapshot, done_at, done_by, amount) values (k.r, k.o, 'done', v_now, now(), actor, public.mes_sales_amount(k.r, k.o))
      on conflict (request_id, order_id) do update set status = 'done', done_at = now(), done_by = actor, amount = excluded.amount where public.mes_sales_handoffs.status <> 'done';
    elsif p_action = 'undo' then
      if h.export_count > 0 then update public.mes_sales_handoffs set status = 'exported', done_at = null, done_by = null where id = h.id;
      else delete from public.mes_sales_handoffs where id = h.id; end if;
    else
      if v_now = '{}'::jsonb then delete from public.mes_sales_handoffs where id = h.id;  -- 이카운트 판매도 지움 → 다시 출고하면 새로 넘김
      else update public.mes_sales_handoffs set snapshot = v_now, amount = public.mes_sales_amount(k.r, k.o), status = 'done', done_at = now(), done_by = actor where id = h.id; end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 설정: 시작일(이 날부터 출고한 것), 거래유형 코드, 출하창고 코드, 판매담당자(모든 판매에 같은 값)
create or replace function public.save_mes_sales_config(p jsonb) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다.'; end if;
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'start','') !~ '^(\d{4}-\d{2}-\d{2})?$'
     or coalesce(p->>'io_type','') !~ '^[0-9A-Za-z]{0,10}$' or coalesce(p->>'warehouse','') !~ '^[0-9A-Za-z_-]{0,20}$' or length(coalesce(p->>'seller','')) > 30 then raise exception '설정 값을 확인하세요.'; end if;
  perform nullif(p->>'start','')::date;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('sales_handoff', jsonb_build_object('start', coalesce(p->>'start',''), 'io_type', coalesce(p->>'io_type',''), 'warehouse', coalesce(p->>'warehouse',''), 'seller', btrim(coalesce(p->>'seller',''))), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

create or replace function public.save_mes_sales_slip(p_order uuid, p_date date, p_no integer) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다.'; end if;
  if p_date is null or p_no is null or p_no not between 1 and 99999 then raise exception '주문서 일자와 전표 번호를 확인하세요.'; end if;
  if not exists(select from public.orders where id = p_order) then raise exception '발주서를 찾을 수 없습니다.'; end if;
  insert into public.mes_sales_slips(order_id, slip_date, slip_no, updated_by) values (p_order, p_date, p_no, auth.uid())
  on conflict (order_id) do update set slip_date = excluded.slip_date, slip_no = excluded.slip_no, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

revoke all on function public.save_mes_sales_slip(uuid, date, integer), public.can_handoff_sales(), public.mes_sales_snapshot(uuid, uuid), public.mes_sales_amount(uuid, uuid), public.list_mes_sales_handoffs(), public.mark_mes_sales_handoffs(text, jsonb), public.save_mes_sales_config(jsonb) from public, anon, authenticated;
grant execute on function public.save_mes_sales_slip(uuid, date, integer), public.can_handoff_sales(), public.list_mes_sales_handoffs(), public.mark_mes_sales_handoffs(text, jsonb), public.save_mes_sales_config(jsonb) to authenticated;

notify pgrst, 'reload schema';
