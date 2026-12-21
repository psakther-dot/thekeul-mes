-- 구매발주서(구매처에 보내기, 2026-12-22 사용자 선택 시안 A: docs/mockup/purchase-order.html)
-- 사용자: "구매부서에서 요청을 누르면 거래처에 구매요청을 할 수 있게, 매번 새로 입력하는 게 번거로워서. 팩스나 이메일로 전송이 목적"
-- 흐름: 구매 메뉴에서 요청됨 요청 여러 건 체크 → 구매발주서 작성(구매처·납품일·장소·단가·전달 사항, 대부분 자동) → 보내기
--       (지금은 인쇄·PDF 후 복합기 팩스 / PC 메일 프로그램 열기. MES는 보낸 방법·시각만 기록) → 고른 요청은 "주문함".
-- 구매처 연락처(팩스·이메일)는 이카운트 거래처에 없어서 MES에 따로 저장한다(이카운트로 보내지 않음).
-- 회사 정보(문서 아래 상호·전화·팩스·담당)는 mes_ui_settings 'purchase_company'에 저장.
-- 앞 migration(20261222090000_purchase_request.sql)의 표에 칸 3개를 더하고, 목록·상태 함수 2개를 바꾼다. 다른 기존 표는 바꾸지 않는다.

create table if not exists public.mes_purchase_vendors (
    id uuid primary key default gen_random_uuid(),
    cust_cd text check (cust_cd is null or length(cust_cd) <= 30),
    name text not null check (btrim(name) <> '' and length(name) <= 100),
    contact text not null default '' check (length(contact) <= 50),
    phone text not null default '' check (length(phone) <= 40),
    fax text not null default '' check (length(fax) <= 40),
    email text not null default '' check (length(email) <= 120),
    memo text not null default '' check (length(memo) <= 300),
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now(),
    updated_at timestamp with time zone not null default now()
);
create unique index if not exists mes_purchase_vendors_name_key on public.mes_purchase_vendors (lower(btrim(name)));

create table if not exists public.mes_purchase_orders (
    id uuid primary key default gen_random_uuid(),
    po_no text not null unique,
    vendor_id uuid references public.mes_purchase_vendors(id) on delete set null,
    vendor_name text not null,
    vendor_contact text not null default '',
    vendor_fax text not null default '',
    vendor_email text not null default '',
    deliver_date date,
    deliver_place text not null default '' check (length(deliver_place) <= 300),
    note text not null default '' check (length(note) <= 1000),
    send_method text not null check (send_method in ('fax','email','print')),
    send_count integer not null default 1,
    sent_at timestamp with time zone not null default now(),
    sent_by uuid references auth.users(id),
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create index if not exists mes_purchase_orders_at_idx on public.mes_purchase_orders(created_at desc);

alter table public.mes_purchase_requests add column if not exists po_id uuid references public.mes_purchase_orders(id) on delete set null;
alter table public.mes_purchase_requests add column if not exists vendor_id uuid references public.mes_purchase_vendors(id) on delete set null;
alter table public.mes_purchase_requests add column if not exists unit_price numeric check (unit_price is null or (unit_price >= 0 and unit_price < 10000000000));
create index if not exists mes_purchase_requests_po_idx on public.mes_purchase_requests(po_id);

alter table public.mes_purchase_vendors enable row level security;
alter table public.mes_purchase_orders enable row level security;
drop policy if exists mes_purchase_vendors_read on public.mes_purchase_vendors;
create policy mes_purchase_vendors_read on public.mes_purchase_vendors for select to authenticated using (true);
drop policy if exists mes_purchase_orders_read on public.mes_purchase_orders;
create policy mes_purchase_orders_read on public.mes_purchase_orders for select to authenticated using (true);
revoke all on public.mes_purchase_vendors, public.mes_purchase_orders from anon, authenticated;
grant select on public.mes_purchase_vendors, public.mes_purchase_orders to authenticated;

-- 구매요청 목록: 발주서 번호·구매처·단가·현장주소·이 품목을 마지막으로 산 구매처(작성 창 자동 채움용) 추가
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''), 'site_address', coalesce(o.site_address, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id, 'unit_price', r.unit_price,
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

-- 상태 바꾸기: unorder(주문함→요청됨)일 때 구매발주서 연결도 푼다. 나머지는 앞 migration과 같음.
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
    update public.mes_purchase_requests set status = 'requested', ordered_by = null, ordered_at = null, po_id = null where id = p_id;
  elsif p_action = 'cancel' then
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '요청한 사람이나 관리자·생산관리만 취소할 수 있습니다.'; end if;
    elsif r.status = 'ordered' and r.received_qty = 0 then
      if not public.can_manage_purchase() then raise exception '주문한 요청은 관리자·생산관리만 취소할 수 있습니다.'; end if;
    else
      raise exception '입고가 시작된 요청은 취소할 수 없습니다.';
    end if;
    update public.mes_purchase_requests set status = 'cancelled', cancelled_by = actor, cancelled_at = now(), po_id = null where id = p_id;
  else
    raise exception '잘못된 요청입니다.';
  end if;
end;
$$;

-- 구매처 목록(최근에 쓴 순)
create or replace function public.list_mes_purchase_vendors() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'cust_cd', v.cust_cd, 'name', v.name, 'contact', v.contact, 'phone', v.phone,
      'fax', v.fax, 'email', v.email, 'memo', v.memo, 'last_at', l.last_at) order by l.last_at desc nulls last, v.name), '[]'::jsonb)
    from public.mes_purchase_vendors v
    left join (select vendor_id, max(sent_at) last_at from public.mes_purchase_orders group by vendor_id) l on l.vendor_id = v.id
   where auth.uid() is not null
$$;

-- 구매처 저장(새로 만들기·고치기). p = {id?, cust_cd, name, contact, phone, fax, email, memo}
create or replace function public.save_mes_purchase_vendor(p jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v_id uuid; v_name text := btrim(coalesce(p->>'name',''));
begin
  if actor is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  if v_name = '' then raise exception '구매처 이름을 입력하세요.'; end if;
  if nullif(p->>'id','') is null then
    insert into public.mes_purchase_vendors(cust_cd, name, contact, phone, fax, email, memo, created_by)
    values (nullif(btrim(coalesce(p->>'cust_cd','')),''), v_name, btrim(coalesce(p->>'contact','')), btrim(coalesce(p->>'phone','')),
            btrim(coalesce(p->>'fax','')), btrim(coalesce(p->>'email','')), btrim(coalesce(p->>'memo','')), actor)
    returning id into v_id;
  else
    update public.mes_purchase_vendors set cust_cd = nullif(btrim(coalesce(p->>'cust_cd','')),''), name = v_name,
      contact = btrim(coalesce(p->>'contact','')), phone = btrim(coalesce(p->>'phone','')), fax = btrim(coalesce(p->>'fax','')),
      email = btrim(coalesce(p->>'email','')), memo = btrim(coalesce(p->>'memo','')), updated_at = now()
     where id = (p->>'id')::uuid returning id into v_id;
    if v_id is null then raise exception '구매처가 없습니다.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 이름의 구매처가 이미 있습니다.';
end;
$$;

-- 구매발주서 만들기(= 보냄으로 기록). p_lines = [{id, qty, unit_price}] (요청됨 상태 구매요청만).
-- 고른 요청은 주문함 + 이 발주서·구매처·수량·단가로 바뀐다. 돌려주는 값: {id, po_no}
create or replace function public.create_mes_purchase_order(p_vendor_id uuid, p_lines jsonb, p_deliver_date date, p_deliver_place text, p_note text, p_method text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v public.mes_purchase_vendors; x jsonb; r public.mes_purchase_requests;
  v_id uuid; v_no text; v_day text := to_char(now() at time zone 'Asia/Seoul', 'YYMMDD'); v_seq integer; v_qty numeric; v_price numeric;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '구매발주서를 만들 권한이 없습니다(관리자·생산관리).'; end if;
  if p_method not in ('fax','email','print') then raise exception '보내는 방법을 고르세요.'; end if;
  select * into v from public.mes_purchase_vendors where id = p_vendor_id;
  if not found then raise exception '구매처를 고르세요.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception '품목을 고르세요.'; end if;
  perform pg_advisory_xact_lock(hashtext('mes_purchase_po_no'));
  select coalesce(max(nullif(split_part(po_no, '-', 3), '')::integer), 0) + 1 into v_seq from public.mes_purchase_orders where po_no like 'PO-' || v_day || '-%';
  v_no := 'PO-' || v_day || '-' || lpad(v_seq::text, 3, '0');
  insert into public.mes_purchase_orders(po_no, vendor_id, vendor_name, vendor_contact, vendor_fax, vendor_email, deliver_date, deliver_place, note, send_method, sent_by, created_by)
  values (v_no, v.id, v.name, v.contact, v.fax, v.email, p_deliver_date, btrim(coalesce(p_deliver_place,'')), btrim(coalesce(p_note,'')), p_method, actor, actor)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into r from public.mes_purchase_requests where id = nullif(x->>'id','')::uuid for update;
    if not found then raise exception '구매요청이 없습니다.'; end if;
    if r.status <> 'requested' then raise exception '%: 요청됨 상태만 구매발주서에 넣을 수 있습니다(이미 주문했거나 취소됨).', r.item_name; end if;
    v_qty := coalesce(nullif(x->>'qty','')::numeric, r.qty);
    if v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 수량을 확인하세요.', r.item_name; end if;
    v_price := nullif(x->>'unit_price','')::numeric;
    if v_price is not null and (v_price < 0 or v_price >= 10000000000) then raise exception '%: 단가를 확인하세요.', r.item_name; end if;
    update public.mes_purchase_requests set status = 'ordered', ordered_by = actor, ordered_at = now(), po_id = v_id, vendor_id = v.id, qty = v_qty, unit_price = v_price
     where id = r.id;
  end loop;
  return jsonb_build_object('id', v_id, 'po_no', v_no);
end;
$$;

-- 다시 보내기(보낸 방법·시각만 새로 기록)
create or replace function public.resend_mes_purchase_order(p_id uuid, p_method text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if p_method not in ('fax','email','print') then raise exception '보내는 방법을 고르세요.'; end if;
  update public.mes_purchase_orders set send_method = p_method, send_count = send_count + 1, sent_at = now(), sent_by = auth.uid() where id = p_id;
  if not found then raise exception '구매발주서가 없습니다.'; end if;
end;
$$;

-- 구매발주서 목록(품목은 연결된 구매요청에서)
create or replace function public.list_mes_purchase_orders() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'po_no', o.po_no, 'vendor_id', o.vendor_id, 'vendor_name', o.vendor_name,
      'vendor_contact', o.vendor_contact, 'vendor_fax', o.vendor_fax, 'vendor_email', o.vendor_email,
      'deliver_date', o.deliver_date, 'deliver_place', o.deliver_place, 'note', o.note, 'send_method', o.send_method, 'send_count', o.send_count,
      'sent_at', o.sent_at, 'sender', coalesce(p.display_name, ''), 'created_at', o.created_at,
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'order_no', r.order_no, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
          'qty', r.qty, 'unit_price', r.unit_price, 'received_qty', r.received_qty, 'status', r.status) order by r.order_no, r.line_no)
        from public.mes_purchase_requests r where r.po_id = o.id), '[]'::jsonb))
      order by o.created_at desc), '[]'::jsonb)
    from public.mes_purchase_orders o
    left join public.profiles p on p.user_id = o.sent_by
   where auth.uid() is not null
$$;

-- 회사 정보(구매발주서 문서 아래): {name, address, phone, fax, email, person}
create or replace function public.save_mes_purchase_company(p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if jsonb_typeof(p) is distinct from 'object' or length(p::text) > 2000 then raise exception '잘못된 요청입니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at) values ('purchase_company', p, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.list_mes_purchase_vendors() from public, anon;
revoke all on function public.save_mes_purchase_vendor(jsonb) from public, anon;
revoke all on function public.create_mes_purchase_order(uuid, jsonb, date, text, text, text) from public, anon;
revoke all on function public.resend_mes_purchase_order(uuid, text) from public, anon;
revoke all on function public.list_mes_purchase_orders() from public, anon;
revoke all on function public.save_mes_purchase_company(jsonb) from public, anon;
grant execute on function public.list_mes_purchase_vendors() to authenticated;
grant execute on function public.save_mes_purchase_vendor(jsonb) to authenticated;
grant execute on function public.create_mes_purchase_order(uuid, jsonb, date, text, text, text) to authenticated;
grant execute on function public.resend_mes_purchase_order(uuid, text) to authenticated;
grant execute on function public.list_mes_purchase_orders() to authenticated;
grant execute on function public.save_mes_purchase_company(jsonb) to authenticated;
notify pgrst, 'reload schema';
