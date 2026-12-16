-- 후처리 관리(2026-12-16, 사용자 요청): 도금·도장 품목을 보내고 받는 기록
--   보낼 품목 → 보내기(업체·수량·날짜) → 나가 있음 → 입고(나눠서 가능) → 입고 완료
-- 예전 외주 반출·입고(mes_outsource_moves)는 공정이 지정된 품목에서만 움직여 공정 등록 폐지 뒤로는 쓸 수 없다. 그 표·함수는 그대로 둔다.
-- 도금/도장 구분은 화면에서 품목명으로 자동 판단하고(src/finish.ts), 사람이 바꾼 것만 mes_finish_kinds에 남긴다.
-- 완료 체크·출고에는 영향을 주지 않는다. 기존 함수·표는 바꾸지 않는다(새 표 3개, 함수, 트리거 1개만 추가).
-- 권한: 보내기·입고 = 관리자, 생산관리, 출하 담당자(dispatch_handlers). 보기 = 등록된 계정 모두.

-- 사람이 정한 후처리 구분(없으면 화면의 자동 판단)
create table if not exists public.mes_finish_kinds (
    line_id uuid primary key references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint','none')),
    set_by uuid not null references auth.users(id),
    set_at timestamp with time zone not null default now()
);
-- 보낸 기록
create table if not exists public.mes_finish_shipments (
    id uuid primary key default gen_random_uuid(),
    line_id uuid not null references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint')),
    vendor text not null check (char_length(vendor) between 1 and 60),
    qty numeric not null check (qty > 0),
    sent_on date not null,
    note text not null default '' check (char_length(note) <= 500),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_shipments_line_idx on public.mes_finish_shipments(line_id);
-- 받은 기록(한 번 보낸 것을 나눠서 받을 수 있음)
create table if not exists public.mes_finish_receipts (
    id uuid primary key default gen_random_uuid(),
    shipment_id uuid not null references public.mes_finish_shipments(id) on delete cascade,
    qty numeric not null check (qty > 0),
    received_on date not null,
    note text not null default '' check (char_length(note) <= 500),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_receipts_shipment_idx on public.mes_finish_receipts(shipment_id);
-- 읽기·쓰기 모두 아래 함수로만
alter table public.mes_finish_kinds enable row level security;
alter table public.mes_finish_shipments enable row level security;
alter table public.mes_finish_receipts enable row level security;
revoke all on public.mes_finish_kinds, public.mes_finish_shipments, public.mes_finish_receipts from anon, authenticated;

create or replace function public.can_manage_finish() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(select 1 from public.profiles where user_id=(select auth.uid()) and role in ('admin','production'))
      or exists(select 1 from public.dispatch_handlers where user_id=(select auth.uid()));
$$;

-- 아직 안 돌아온 수량
create or replace function public.mes_finish_left(p_shipment_id uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select s.qty - coalesce((select sum(r.qty) from public.mes_finish_receipts r where r.shipment_id=s.id and r.cancelled_at is null),0)
  from public.mes_finish_shipments s where s.id=p_shipment_id and s.cancelled_at is null;
$$;

-- 후처리 구분 바꾸기. p_kind = plate | paint | none | null(자동 판단으로 되돌림)
create or replace function public.set_mes_finish_kind(p_line_ids uuid[], p_kind text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리 구분을 바꿀 권한이 없습니다.'; end if;
  if p_line_ids is null or cardinality(p_line_ids) not between 1 and 500 then raise exception '품목을 선택하세요.'; end if;
  if p_kind is null then
    delete from public.mes_finish_kinds where line_id = any(p_line_ids);
  else
    if p_kind not in ('plate','paint','none') then raise exception '후처리 구분이 올바르지 않습니다.'; end if;
    insert into public.mes_finish_kinds(line_id, kind, set_by)
      select l.id, p_kind, actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do update set kind=excluded.kind, set_by=excluded.set_by, set_at=now();
  end if;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 보내기. p_items = [{"line_id","kind","vendor","qty"}]. 하나라도 안 되면 전부 취소된다.
create or replace function public.send_mes_finish(p_items jsonb, p_sent_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  o public.orders;
  q numeric;
  away numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 보낼 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '보낼 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_sent_on is null or p_sent_on > current_date+1 then raise exception '보낸 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update; -- 같은 품목을 동시에 보내지 못하게
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    select * into o from public.orders where id=l.order_id;
    if exists(select from public.mes_order_cancellations c where c.order_id=o.id) then raise exception '% : 취소된 발주서입니다.', o.order_no; end if;
    if o.shipment_status='shipped' then raise exception '% : 이미 출고완료된 발주서입니다.', o.order_no; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '% %번 : 도금인지 도장인지 고르세요.', o.order_no, l.line_no; end if;
    if coalesce(trim(v->>'vendor'),'')='' then raise exception '% %번 : 업체를 고르세요.', o.order_no, l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' then raise exception '% %번 : 수량을 확인하세요.', o.order_no, l.line_no; end if;
    away := coalesce((select sum(public.mes_finish_left(s.id)) from public.mes_finish_shipments s where s.line_id=l.id and s.cancelled_at is null),0);
    if away + q > l.order_qty then
      raise exception '% %번 % : 주문 %개 중 이미 %개가 나가 있어 %개를 더 보낼 수 없습니다.', o.order_no, l.line_no, l.item_name, trim_scale(l.order_qty::numeric), trim_scale(away), trim_scale(q);
    end if;
    insert into public.mes_finish_shipments(line_id, kind, vendor, qty, sent_on, note, created_by)
      values(l.id, v->>'kind', trim(v->>'vendor'), q, p_sent_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고. p_items = [{"shipment_id","qty"}]. 취소된 발주서 것도 물건은 돌아오므로 받을 수 있다.
create or replace function public.receive_mes_finish(p_items jsonb, p_received_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  s public.mes_finish_shipments;
  q numeric;
  rest numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 입고할 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '입고할 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_received_on is null or p_received_on > current_date+1 then raise exception '받은 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'shipment_id' loop
    select * into s from public.mes_finish_shipments where id=(v->>'shipment_id')::uuid for update;
    if not found or s.cancelled_at is not null then raise exception '보낸 기록이 없습니다. 새로고침 후 다시 하세요.'; end if;
    if p_received_on < s.sent_on then raise exception '받은 날이 보낸 날(%)보다 빠릅니다.', s.sent_on; end if;
    q := (v->>'qty')::numeric;
    rest := public.mes_finish_left(s.id);
    if q is null or q<=0 or q::text='NaN' then raise exception '받은 수량을 확인하세요.'; end if;
    if q > rest then raise exception '남은 수량(%)보다 많이 입고할 수 없습니다.', trim_scale(rest); end if;
    insert into public.mes_finish_receipts(shipment_id, qty, received_on, note, created_by)
      values(s.id, q, p_received_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 잘못 보낸 기록 취소(입고한 것이 있으면 입고부터 취소)
create or replace function public.cancel_mes_finish(p_shipment_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '보내기를 취소할 권한이 없습니다.'; end if;
  if p_shipment_ids is null or cardinality(p_shipment_ids) not between 1 and 200 then raise exception '취소할 품목을 선택하세요.'; end if;
  perform 1 from public.mes_finish_shipments where id = any(p_shipment_ids) order by id for update;
  if exists(select from public.mes_finish_receipts r where r.shipment_id = any(p_shipment_ids) and r.cancelled_at is null) then
    raise exception '이미 입고한 수량이 있습니다. 입고를 먼저 취소하세요.';
  end if;
  update public.mes_finish_shipments set cancelled_at=now(), cancelled_by=actor where id = any(p_shipment_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 입고 취소(나가 있음으로 되돌림)
create or replace function public.cancel_mes_finish_receipts(p_receipt_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x record;
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '입고를 취소할 권한이 없습니다.'; end if;
  if p_receipt_ids is null or cardinality(p_receipt_ids) not between 1 and 200 then raise exception '취소할 입고를 선택하세요.'; end if;
  perform 1 from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) order by l.id for update;
  update public.mes_finish_receipts set cancelled_at=now(), cancelled_by=actor where id = any(p_receipt_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  -- 입고한 뒤 다시 보낸 품목이면, 되돌렸을 때 나가 있는 수량이 주문 수량을 넘을 수 있다
  for x in select l.id, l.item_name, l.order_qty,
      (select coalesce(sum(public.mes_finish_left(s2.id)),0) from public.mes_finish_shipments s2 where s2.line_id=l.id and s2.cancelled_at is null) as away
    from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) loop
    if x.away > x.order_qty then raise exception '% : 다시 보낸 기록이 있어 입고를 취소할 수 없습니다. 다시 보낸 것을 먼저 취소하세요.', x.item_name; end if;
  end loop;
  return n;
end;
$$;

-- 화면용 전체 목록. 취소한 기록은 빼고, 다 받은 지 p_days일이 지난 것도 뺀다.
--   보낸 수량 합계(sent)는 지난 것까지 모두 더해, 이미 다녀온 품목이 '보낼 품목'에 다시 나오지 않게 한다.
create or replace function public.list_mes_finish(p_days integer default 90) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  since date := current_date - least(greatest(coalesce(p_days,90),1),3650);
  result jsonb;
begin
  if not exists(select from public.profiles where user_id=auth.uid()) then raise exception '후처리 목록을 볼 권한이 없습니다.'; end if;
  with s as (
    select x.*, coalesce((select sum(r.qty) from public.mes_finish_receipts r where r.shipment_id=x.id and r.cancelled_at is null),0) as got,
      (select max(r.received_on) from public.mes_finish_receipts r where r.shipment_id=x.id and r.cancelled_at is null) as last_on
    from public.mes_finish_shipments x where x.cancelled_at is null
  )
  select jsonb_build_object(
    'can_manage', public.can_manage_finish(),
    'kinds', (select coalesce(jsonb_object_agg(k.line_id, k.kind),'{}'::jsonb) from public.mes_finish_kinds k),
    'sent', (select coalesce(jsonb_agg(jsonb_build_object('line_id',t.line_id,'kind',t.kind,'qty',t.qty)),'[]'::jsonb)
      from (select s.line_id, s.kind, sum(s.qty) as qty from s group by s.line_id, s.kind) t),
    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'kind',s.kind,'vendor',s.vendor,'qty',s.qty,'got',s.got,
        'sent_on',s.sent_on,'last_on',s.last_on,'note',s.note,'by',coalesce(p.display_name,''),
        'receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'qty',r.qty,'received_on',r.received_on,'note',r.note,'by',coalesce(p2.display_name,'')) order by r.received_on, r.created_at),'[]'::jsonb)
          from public.mes_finish_receipts r left join public.profiles p2 on p2.user_id=r.created_by where r.shipment_id=s.id and r.cancelled_at is null)
      ) order by s.sent_on, s.created_at, s.id),'[]'::jsonb)
      from s left join public.profiles p on p.user_id=s.created_by where s.got < s.qty or s.last_on >= since)
  ) into result;
  return result;
end;
$$;

-- 후처리 나가 있는 품목은 작업지시 취소·품목 삭제·발주서 삭제로 사라지지 않게 막는다
create or replace function public.guard_mes_finish_away() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if exists(select from public.mes_finish_shipments s where s.line_id=old.id and s.cancelled_at is null and public.mes_finish_left(s.id) > 0) then
    raise exception '후처리 나가 있는 품목이 있습니다(%). 후처리 관리에서 입고하거나 보내기를 취소한 뒤 하세요.', old.item_name;
  end if;
  return old;
end;
$$;
drop trigger if exists mes_finish_away_guard on public.order_lines;
create trigger mes_finish_away_guard before delete on public.order_lines
  for each row execute function public.guard_mes_finish_away();

revoke all on function public.can_manage_finish(), public.mes_finish_left(uuid), public.set_mes_finish_kind(uuid[],text), public.send_mes_finish(jsonb,date,text),
  public.receive_mes_finish(jsonb,date,text), public.cancel_mes_finish(uuid[]), public.cancel_mes_finish_receipts(uuid[]), public.list_mes_finish(integer),
  public.guard_mes_finish_away() from public, anon, authenticated;
grant execute on function public.can_manage_finish(), public.set_mes_finish_kind(uuid[],text), public.send_mes_finish(jsonb,date,text),
  public.receive_mes_finish(jsonb,date,text), public.cancel_mes_finish(uuid[]), public.cancel_mes_finish_receipts(uuid[]), public.list_mes_finish(integer) to authenticated;

notify pgrst, 'reload schema';
