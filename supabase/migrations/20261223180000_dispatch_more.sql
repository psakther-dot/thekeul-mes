-- 출고관리 추가 기능(2026-12-23 사용자 선택: 전부 A, 시안 docs/mockup/dispatch-more.html)
--  2. 차량·송장 기록: dispatch_requests에 칸 추가(차량번호·기사·연락처·차 종류·운임·운임 부담·택배사·송장번호·박스 수)
--  3. 출고완료 되돌리기: undo_mes_dispatch — 출고완료 → 진행중, 그때 빠진 재고·예약을 되돌리고 자동으로 된 완료 표시만 풂
--  5. 상차 확인: ship_mes_dispatch — 실은 수량대로 출고완료(원래 요청 수량은 load_before에 남겨 되돌릴 때 씀)
--  6. 출고 사진·인수증: 표 mes_dispatch_photos + 비공개 저장소 mes-dispatch-photos
--  7. 요청 수정: edit_mes_dispatch_request — 방식·하차·주소·수량, 바뀐 기록 mes_dispatch_changes, 출고팀 확인 뒤 고치면 edit_unseen
--  1·4·8(인쇄·오늘 나갈 것·출고 현황)은 DB 변경 없음
-- 기존 함수는 바꾸지 않는다(process_dispatch_request를 그대로 불러 씀). 기존 데이터 변경 없음. 두 번 적용해도 됨.

alter table public.dispatch_requests
  add column if not exists car_no text not null default '',
  add column if not exists driver_name text not null default '',
  add column if not exists driver_phone text not null default '',
  add column if not exists car_type text not null default '',
  add column if not exists carrier text not null default '',
  add column if not exists tracking_no text not null default '',
  add column if not exists box_qty integer,
  add column if not exists freight_cost numeric,
  add column if not exists freight_payer text not null default '',
  add column if not exists load_before jsonb,
  add column if not exists edited_at timestamp with time zone,
  add column if not exists edit_unseen boolean not null default false;

create table if not exists public.mes_dispatch_changes (
    id bigint generated always as identity primary key,
    request_id uuid not null references public.dispatch_requests(id) on delete cascade,
    kind text not null check (kind in ('edit','load','undo')),
    changes jsonb not null default '[]'::jsonb,
    reason text not null default '' check (length(reason) <= 500),
    changed_by uuid references auth.users(id),
    changed_at timestamp with time zone not null default now()
);
create index if not exists mes_dispatch_changes_req_idx on public.mes_dispatch_changes(request_id, changed_at desc);

create table if not exists public.mes_dispatch_photos (
    id uuid primary key default gen_random_uuid(),
    request_id uuid not null references public.dispatch_requests(id) on delete cascade,
    kind text not null check (kind in ('상차','인수증')),
    storage_path text not null unique,
    uploaded_by uuid references auth.users(id),
    uploaded_at timestamp with time zone not null default now(),
    check (left(storage_path, 37) = request_id::text || '/')
);
create index if not exists mes_dispatch_photos_req_idx on public.mes_dispatch_photos(request_id);

alter table public.mes_dispatch_changes enable row level security;
alter table public.mes_dispatch_photos enable row level security;
drop policy if exists mes_dispatch_changes_read on public.mes_dispatch_changes;
create policy mes_dispatch_changes_read on public.mes_dispatch_changes for select to authenticated using (true);
drop policy if exists mes_dispatch_photos_read on public.mes_dispatch_photos;
create policy mes_dispatch_photos_read on public.mes_dispatch_photos for select to authenticated using (true);
revoke all on public.mes_dispatch_changes, public.mes_dispatch_photos from anon, authenticated;
grant select on public.mes_dispatch_changes, public.mes_dispatch_photos to authenticated;

-- 출고 처리할 수 있는 사람 = 관리자 + 출하 담당(process_dispatch_request와 같은 기준)
create or replace function public.can_handle_dispatch() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(select from public.profiles where user_id = auth.uid() and role = 'admin')
      or exists(select from public.dispatch_handlers where user_id = auth.uid())
$$;
-- 출고 정보(차량·송장·사진)를 적을 수 있는 사람 = 위 + 영업
create or replace function public.can_note_dispatch() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select public.can_handle_dispatch() or exists(select from public.profiles where user_id = auth.uid() and role = 'sales')
$$;

-- 2. 차량·송장
create or replace function public.save_mes_dispatch_info(p_id uuid, p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare r public.dispatch_requests; v_cost numeric; v_box integer; k text;
begin
  if auth.uid() is null or not public.can_note_dispatch() then raise exception '차량·송장을 적을 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '잘못된 요청입니다.'; end if;
  foreach k in array array['car_no','driver_name','driver_phone','car_type','carrier','tracking_no','freight_payer'] loop
    if length(coalesce(p->>k,'')) > 60 then raise exception '너무 깁니다(60자까지).'; end if;
  end loop;
  if coalesce(p->>'freight_payer','') not in ('','우리 회사','거래처') then raise exception '운임 부담을 확인하세요.'; end if;
  v_cost := nullif(btrim(p->>'freight_cost'),'')::numeric;
  if v_cost < 0 or v_cost >= 1000000000 then raise exception '운임을 확인하세요.'; end if;
  v_box := nullif(btrim(p->>'box_qty'),'')::integer;
  if v_box < 0 or v_box > 100000 then raise exception '박스 수를 확인하세요.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status in ('cancelled','rejected') then raise exception '취소·반려된 요청에는 적을 수 없습니다.'; end if;
  update public.dispatch_requests set
    car_no = case when r.method='vehicle' then btrim(coalesce(p->>'car_no','')) else '' end,
    driver_name = case when r.method='vehicle' then btrim(coalesce(p->>'driver_name','')) else '' end,
    driver_phone = case when r.method='vehicle' then btrim(coalesce(p->>'driver_phone','')) else '' end,
    car_type = case when r.method='vehicle' then btrim(coalesce(p->>'car_type','')) else '' end,
    carrier = case when r.method='parcel' then btrim(coalesce(p->>'carrier','')) else '' end,
    tracking_no = case when r.method='parcel' then btrim(coalesce(p->>'tracking_no','')) else '' end,
    box_qty = case when r.method='parcel' then v_box end,
    freight_cost = v_cost,
    freight_payer = coalesce(p->>'freight_payer','')
  where id = p_id;
end;
$$;

-- 7. 요청 수정. p = {method, parcel_type, address, unload_at, unload_type, sender_info, recipient_info, items:[{line_id, qty}]}
--    품목은 줄이거나 빼거나 수량만 바꿈(새 품목 추가는 예전처럼 발주서 조회 → 기존 요청에 추가)
create or replace function public.edit_mes_dispatch_request(p_id uuid, p jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; ch jsonb := '[]'::jsonb; i record; v_qty numeric; v_other numeric; v_left integer;
  v_method text := p->>'method'; v_ptype text; v_addr text := btrim(coalesce(p->>'address','')); v_unload timestamptz; v_utype text; v_send text; v_recv text;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.created_by is distinct from actor and not exists(select from public.profiles where user_id = actor and role in ('admin','sales')) then raise exception '출고요청을 고칠 권한이 없습니다(관리자·영업·요청한 사람).'; end if;
  if r.status not in ('requested','confirmed') then raise exception '출고요청·진행중일 때만 고칠 수 있습니다.'; end if;
  if v_method is null or v_method not in ('vehicle','parcel') or v_addr = '' or length(v_addr) > 1000 then raise exception '출고방식과 주소를 확인하세요.'; end if;
  if v_method = 'vehicle' then
    v_unload := nullif(p->>'unload_at','')::timestamptz; v_utype := nullif(p->>'unload_type','');
    if v_unload is null then raise exception '하차 일시를 넣으세요.'; end if;
    if v_utype is not null and v_utype not in ('당착','야상') then raise exception '도착 구분은 당착 또는 야상만 고를 수 있습니다'; end if;
  else
    v_ptype := p->>'parcel_type'; v_send := btrim(coalesce(p->>'sender_info','')); v_recv := btrim(coalesce(p->>'recipient_info',''));
    if v_ptype is null or v_ptype not in ('현불택배','착불택배','현불화물','착불화물') or v_send = '' or v_recv = '' then raise exception '택배·화물 정보를 확인하세요.'; end if;
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception '품목을 하나 이상 남기세요.'; end if;
  if (select count(*) <> count(distinct x->>'line_id') from jsonb_array_elements(p->'items') x) then raise exception '중복 품목이 포함되었습니다'; end if;
  if exists(select from jsonb_array_elements(p->'items') x where not exists(select from public.dispatch_request_items d where d.request_id = p_id and d.line_id = (x->>'line_id')::uuid))
    then raise exception '다른 사람이 품목을 바꿨습니다. 새로고침한 뒤 다시 하세요.'; end if;
  -- 같은 발주서의 다른 출고요청과 수량이 겹치지 않게 발주서를 잠금(create_dispatch_request와 같음)
  perform 1 from public.orders o where o.id in (select l.order_id from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id where d.request_id = p_id) order by o.id for update;

  if (v_method, coalesce(v_ptype,'')) is distinct from (r.method, coalesce(r.parcel_type,'')) then
    ch := ch || jsonb_build_object('label','출고방식','before',case when r.method='vehicle' then '배차출고' else r.parcel_type end,'after',case when v_method='vehicle' then '배차출고' else v_ptype end); end if;
  if coalesce(v_utype,'') <> coalesce(r.unload_type,'') then ch := ch || jsonb_build_object('label','도착 구분','before',coalesce(r.unload_type,''),'after',coalesce(v_utype,'')); end if;
  if v_unload is distinct from r.unload_at then
    ch := ch || jsonb_build_object('label','하차일시','before',coalesce(to_char(r.unload_at at time zone 'Asia/Seoul','MM-DD HH24:MI'),''),'after',coalesce(to_char(v_unload at time zone 'Asia/Seoul','MM-DD HH24:MI'),'')); end if;
  if v_addr <> r.address then ch := ch || jsonb_build_object('label','주소','before',r.address,'after',v_addr); end if;
  if coalesce(v_send,'') <> coalesce(r.sender_info,'') then ch := ch || jsonb_build_object('label','발화주','before',coalesce(r.sender_info,''),'after',coalesce(v_send,'')); end if;
  if coalesce(v_recv,'') <> coalesce(r.recipient_info,'') then ch := ch || jsonb_build_object('label','수화주','before',coalesce(r.recipient_info,''),'after',coalesce(v_recv,'')); end if;

  for i in select d.line_id, d.qty, l.item_name, l.spec, l.order_qty, x.v->>'qty' as nq, x.v is not null as keep
             from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id
             left join lateral (select v from jsonb_array_elements(p->'items') v where (v->>'line_id')::uuid = d.line_id) x on true
            where d.request_id = p_id order by l.line_no loop
    if not i.keep then
      delete from public.dispatch_request_items where request_id = p_id and line_id = i.line_id;
      ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')), 'before', trim_scale(i.qty)::text, 'after', '뺌');
      continue;
    end if;
    v_qty := nullif(i.nq,'')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception '%: 수량을 확인하세요.', i.item_name; end if;
    if v_qty <> i.qty then
      select coalesce(sum(d2.qty),0) into v_other from public.dispatch_request_items d2 join public.dispatch_requests r2 on r2.id = d2.request_id
       where d2.line_id = i.line_id and d2.request_id <> p_id and r2.status not in ('cancelled','rejected');
      if v_qty > i.qty and v_other + v_qty > i.order_qty then raise exception '%: 발주수량을 넘습니다(다른 출고요청 % 포함, 발주 %).', i.item_name, trim_scale(v_other), trim_scale(i.order_qty); end if;
      update public.dispatch_request_items set qty = v_qty where request_id = p_id and line_id = i.line_id;
      ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')) || ' 수량', 'before', trim_scale(i.qty)::text, 'after', trim_scale(v_qty)::text);
    end if;
  end loop;
  select count(*) into v_left from public.dispatch_request_items where request_id = p_id;
  if v_left = 0 then raise exception '품목을 하나 이상 남기세요.'; end if;
  if jsonb_array_length(ch) = 0 then return ch; end if;

  update public.dispatch_requests set method = v_method, parcel_type = v_ptype, address = v_addr, unload_at = v_unload, unload_type = v_utype,
    sender_info = v_send, recipient_info = v_recv, edited_at = now(), edit_unseen = edit_unseen or r.status = 'confirmed',
    car_no = case when v_method='vehicle' then car_no else '' end, driver_name = case when v_method='vehicle' then driver_name else '' end,
    driver_phone = case when v_method='vehicle' then driver_phone else '' end, car_type = case when v_method='vehicle' then car_type else '' end,
    carrier = case when v_method='parcel' then carrier else '' end, tracking_no = case when v_method='parcel' then tracking_no else '' end,
    box_qty = case when v_method='parcel' then box_qty end
  where id = p_id;
  insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'edit', ch, actor);
  return ch;
end;
$$;

-- 출고팀이 "바뀐 것 확인"을 누름
create or replace function public.ack_mes_dispatch_edit(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handle_dispatch() then raise exception '출하 담당자 또는 관리자만 확인할 수 있습니다.'; end if;
  update public.dispatch_requests set edit_unseen = false where id = p_id;
end;
$$;

-- 5. 상차 확인 → 실은 수량대로 출고완료. p_items = [{line_id, qty}] (0 = 안 실음). 빠진 품목이 있으면 거절
create or replace function public.ship_mes_dispatch(p_id uuid, p_items jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := auth.uid(); r public.dispatch_requests; before jsonb; ch jsonb := '[]'::jsonb; i record; v_qty numeric; v_sum numeric := 0;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 처리할 수 있습니다'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception '잘못된 요청입니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status <> 'confirmed' then raise exception '진행중(출고팀 확인) 상태에서만 출고완료할 수 있습니다.'; end if;
  if r.edit_unseen then raise exception '요청 내용이 수정되었습니다. 상세에서 [바뀐 것 확인]을 먼저 누르세요.'; end if;
  if (select count(*) from public.dispatch_request_items where request_id = p_id) <> jsonb_array_length(p_items)
     or exists(select from public.dispatch_request_items d where d.request_id = p_id and not exists(select from jsonb_array_elements(p_items) x where (x->>'line_id')::uuid = d.line_id))
    then raise exception '다른 사람이 품목을 바꿨습니다. 새로고침한 뒤 다시 하세요.'; end if;
  select jsonb_agg(jsonb_build_object('line_id', line_id, 'qty', qty)) into before from public.dispatch_request_items where request_id = p_id;
  for i in select d.line_id, d.qty, l.item_name, l.spec, x.v->>'qty' as nq from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id
            join lateral (select v from jsonb_array_elements(p_items) v where (v->>'line_id')::uuid = d.line_id) x on true where d.request_id = p_id order by l.line_no loop
    v_qty := nullif(i.nq,'')::numeric;
    if v_qty is null or v_qty < 0 or v_qty > i.qty then raise exception '%: 실은 수량은 0부터 요청 수량(%)까지입니다.', i.item_name, trim_scale(i.qty); end if;
    v_sum := v_sum + v_qty;
    if v_qty = i.qty then continue; end if;
    ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')), 'before', trim_scale(i.qty)::text, 'after', case when v_qty = 0 then '안 실음' else trim_scale(v_qty)::text end);
    if v_qty = 0 then delete from public.dispatch_request_items where request_id = p_id and line_id = i.line_id;
    else update public.dispatch_request_items set qty = v_qty where request_id = p_id and line_id = i.line_id; end if;
  end loop;
  if v_sum <= 0 then raise exception '실은 품목이 없습니다.'; end if;
  if jsonb_array_length(ch) > 0 then
    update public.dispatch_requests set load_before = before where id = p_id;
    insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'load', ch, actor);
  end if;
  perform public.process_dispatch_request(p_id, 'dispatched', null);
  return ch;
end;
$$;

-- 3. 출고완료 되돌리기 → 진행중. 출하 담당은 3일 안, 관리자는 언제나
create or replace function public.undo_mes_dispatch(p_id uuid, p_reason text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; m record; x jsonb; v_other numeric; v_total numeric; v_qty numeric; v_now numeric;
  v_ready integer; ch jsonb := '[]'::jsonb; v_shipped boolean;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 되돌릴 수 있습니다'; end if;
  if length(btrim(coalesce(p_reason,''))) not between 2 and 500 then raise exception '되돌리는 이유를 2자 이상 적으세요.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status <> 'dispatched' then raise exception '출고완료된 요청만 되돌릴 수 있습니다.'; end if;
  if not exists(select from public.profiles where user_id = actor and role = 'admin') and coalesce(r.dispatched_at, '-infinity'::timestamptz) < now() - interval '3 days' then
    raise exception '출고완료하고 3일이 지난 요청은 관리자만 되돌릴 수 있습니다.'; end if;
  perform 1 from public.orders o where o.id in (select l.order_id from public.order_lines l where l.id in
    (select d.line_id from public.dispatch_request_items d where d.request_id = p_id union select (b->>'line_id')::uuid from jsonb_array_elements(coalesce(r.load_before,'[]'::jsonb)) b)) order by o.id for update;

  -- 재고: 이 출고로 빠진 만큼(되돌렸다 다시 출고한 것까지 합계로) 다시 넣고 예약도 되살림
  for m in select s.item_id, s.line_id, -sum(s.qty) as out_qty, it.item_name, it.spec, it.unit
             from public.mes_stock_moves s join public.mes_stock_items it on it.id = s.item_id
            where s.dispatch_request_id = p_id group by s.item_id, s.line_id, it.item_name, it.spec, it.unit having sum(s.qty) < 0 order by s.item_id loop
    perform 1 from public.mes_stock_items where id = m.item_id for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, line_id, dispatch_request_id, created_by)
    select m.item_id, m.out_qty, 'in', '출고완료 되돌림', concat_ws(' ', o.order_no, o.customer), btrim(p_reason), m.line_id, p_id, actor
      from (select 1) z left join public.order_lines l on l.id = m.line_id left join public.orders o on o.id = l.order_id;
    update public.mes_stock_allocations set used_qty = greatest(0, used_qty - m.out_qty) where line_id = m.line_id and item_id = m.item_id;
    ch := ch || jsonb_build_object('label', '재고 ' || concat_ws(' ', m.item_name, nullif(m.spec,'')), 'before', '', 'after', '+' || trim_scale(m.out_qty)::text || ' ' || m.unit);
  end loop;

  -- 출고완료 때 자동으로 된 완료 표시만 풂(트리거가 같은 순간에 기록 → 시각이 똑같음). 손으로 누른 것은 그대로
  delete from public.mes_line_ready y using public.dispatch_request_items d where d.request_id = p_id and y.line_id = d.line_id and y.ready_at = r.dispatched_at;
  get diagnostics v_ready = row_count;
  if v_ready > 0 then ch := ch || jsonb_build_object('label', '품목 완료 표시', 'before', '완료', 'after', v_ready::text || '품목 풀림'); end if;

  update public.dispatch_requests set status = 'confirmed', dispatched_at = null, dispatched_by = null, load_before = null where id = p_id;

  -- 덜 실어 줄었던 수량을 원래 요청 수량으로(그사이 다른 요청에 들어갔으면 남은 만큼만)
  for x in select * from jsonb_array_elements(coalesce(r.load_before,'[]'::jsonb)) loop
    select l.order_qty into v_total from public.order_lines l where l.id = (x->>'line_id')::uuid;
    if not found then continue; end if;
    select coalesce(sum(d.qty),0) into v_other from public.dispatch_request_items d join public.dispatch_requests q on q.id = d.request_id
     where d.line_id = (x->>'line_id')::uuid and d.request_id <> p_id and q.status not in ('cancelled','rejected');
    select coalesce(max(d.qty),0) into v_now from public.dispatch_request_items d where d.request_id = p_id and d.line_id = (x->>'line_id')::uuid;
    v_qty := greatest(v_now, least((x->>'qty')::numeric, v_total - v_other));
    if v_qty <= 0 or v_qty = v_now then continue; end if;
    insert into public.dispatch_request_items(request_id, line_id, qty) values (p_id, (x->>'line_id')::uuid, v_qty)
      on conflict (request_id, line_id) do update set qty = excluded.qty;
  end loop;

  insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (p_id, 'dispatched', 'confirmed', btrim(p_reason), actor);
  insert into public.mes_dispatch_changes(request_id, kind, changes, reason, changed_by) values (p_id, 'undo', ch, btrim(p_reason), actor);
  select exists(select from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id join public.orders o on o.id = l.order_id where d.request_id = p_id and o.shipment_status = 'shipped') into v_shipped;
  return jsonb_build_object('changes', ch, 'order_shipped', v_shipped);
end;
$$;

-- 상세 창: 바뀐 기록 + 사진(이름 포함)
create or replace function public.get_mes_dispatch_detail(p_id uuid) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select jsonb_build_object(
    'changes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'changes', c.changes, 'reason', c.reason, 'at', c.changed_at, 'by', coalesce(p.display_name,'')) order by c.changed_at desc, c.id desc)
       from public.mes_dispatch_changes c left join public.profiles p on p.user_id = c.changed_by where c.request_id = p_id), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'path', f.storage_path, 'at', f.uploaded_at, 'by', coalesce(p.display_name,''), 'mine', f.uploaded_by = auth.uid()) order by f.uploaded_at, f.id)
       from public.mes_dispatch_photos f left join public.profiles p on p.user_id = f.uploaded_by where f.request_id = p_id), '[]'::jsonb),
    'done_by', (select p.display_name from public.dispatch_requests q join public.profiles p on p.user_id = q.dispatched_by where q.id = p_id))
   where auth.uid() is not null
$$;
-- 목록 📷 숫자: {요청 id: 장수}
create or replace function public.count_mes_dispatch_photos() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_object_agg(request_id, n), '{}'::jsonb) from (select request_id, count(*) n from public.mes_dispatch_photos where auth.uid() is not null group by request_id) t
$$;

-- 6. 사진
create or replace function public.add_mes_dispatch_photo(p_request_id uuid, p_kind text, p_path text) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.can_note_dispatch() then raise exception '사진을 올릴 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  perform 1 from public.dispatch_requests where id = p_request_id and status not in ('cancelled','rejected') for update;
  if not found then raise exception '출고요청이 없거나 취소·반려되었습니다.'; end if;
  if (select count(*) from public.mes_dispatch_photos where request_id = p_request_id) >= 30 then raise exception '사진은 한 요청에 30장까지입니다.'; end if;
  insert into public.mes_dispatch_photos(request_id, kind, storage_path, uploaded_by) values (p_request_id, p_kind, p_path, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
create or replace function public.delete_mes_dispatch_photo(p_id uuid) returns text
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_path text;
begin
  delete from public.mes_dispatch_photos where id = p_id and (uploaded_by = auth.uid() or public.is_admin()) returning storage_path into v_path;
  if v_path is null then raise exception '올린 사람이나 관리자만 지울 수 있습니다.'; end if;
  return v_path;
end;
$$;

revoke all on function public.can_handle_dispatch(), public.can_note_dispatch(), public.save_mes_dispatch_info(uuid, jsonb), public.edit_mes_dispatch_request(uuid, jsonb), public.ack_mes_dispatch_edit(uuid),
  public.ship_mes_dispatch(uuid, jsonb), public.undo_mes_dispatch(uuid, text), public.get_mes_dispatch_detail(uuid), public.count_mes_dispatch_photos(), public.add_mes_dispatch_photo(uuid, text, text), public.delete_mes_dispatch_photo(uuid) from public, anon;
grant execute on function public.can_handle_dispatch(), public.can_note_dispatch(), public.save_mes_dispatch_info(uuid, jsonb), public.edit_mes_dispatch_request(uuid, jsonb), public.ack_mes_dispatch_edit(uuid),
  public.ship_mes_dispatch(uuid, jsonb), public.undo_mes_dispatch(uuid, text), public.get_mes_dispatch_detail(uuid), public.count_mes_dispatch_photos(), public.add_mes_dispatch_photo(uuid, text, text), public.delete_mes_dispatch_photo(uuid) to authenticated;

-- 사진 저장소(비공개, 10MB, 사진만). 보기 = 로그인한 직원, 올리기 = 관리자·영업·출하 담당, 지우기 = 올린 사람·관리자
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mes-dispatch-photos', 'mes-dispatch-photos', false, 10485760, '{image/jpeg,image/png,image/webp}') on conflict (id) do nothing;
drop policy if exists "mes dispatch photos read" on storage.objects;
create policy "mes dispatch photos read" on storage.objects for select to authenticated
  using (bucket_id = 'mes-dispatch-photos' and exists(select 1 from public.profiles p where p.user_id = (select auth.uid())));
drop policy if exists "mes dispatch photos insert" on storage.objects;
create policy "mes dispatch photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'mes-dispatch-photos' and public.can_note_dispatch());
drop policy if exists "mes dispatch photos delete" on storage.objects;
create policy "mes dispatch photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'mes-dispatch-photos' and (owner_id = (select auth.uid())::text or public.is_admin()));

notify pgrst, 'reload schema';
