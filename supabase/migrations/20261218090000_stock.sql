-- 재고관리(2026-12-18, 사용자 선택 시안 C: docs/mockup/inventory.html)
-- 관리 대상: 완제품·구매품. 같은 품목 기준: 품목명 + 규격 + 단위(발주서에 품목 코드가 없어서).
-- 흐름:
--   1) 작업지시할 때 화면이 재고를 보고 "재고 N 사용 → 생산 M"으로 나눠 작업지시 계획(line_plan)의 stockUse에 담아 보낸다.
--      instruct_mes_work_order는 그대로 두고, 작업지시 기록(mes_production_approvals)이 생길 때 트리거가 재고를 "예약"한다.
--      임시저장 발주서는 작업지시가 안 되므로 예약도 없다(사용자 요청).
--   2) 출고요청이 출고완료되면 예약해 둔 수량부터 재고에서 자동 차감(출고 기록).
--   3) 발주 취소 → 남은 예약을 풀고, 취소 되돌리기 → 재고가 되면 다시 예약.
--   4) 취소된 발주서의 완료 품목은 "입고 대기"로 보여주고 사람이 확인해 입고(자동 입고 안 함).
-- 재고 수량 = 입출고 기록(mes_stock_moves) 합계. 가용 = 재고 − 예약(남은 것).
-- 기존 표는 바꾸지 않고 표 3개·함수·트리거만 더한다. 이카운트로 보내지 않는다.

create or replace function public.mes_stock_norm(p text) returns text
    language sql immutable
    set search_path to ''
    as $$ select lower(regexp_replace(btrim(coalesce(p,'')), '\s+', ' ', 'g')) $$;

create table if not exists public.mes_stock_items (
    id uuid primary key default gen_random_uuid(),
    item_name text not null check (btrim(item_name) <> '' and length(item_name) <= 200),
    spec text not null default '' check (length(spec) <= 200),
    unit text not null check (unit in ('M','EA','SET')),
    kind text not null default '완제품' check (kind in ('완제품','구매품')),
    safety_qty numeric not null default 0 check (safety_qty >= 0 and safety_qty < 1000000000),
    note text not null default '' check (length(note) <= 500),
    active boolean not null default true,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create unique index if not exists mes_stock_items_key on public.mes_stock_items (public.mes_stock_norm(item_name), public.mes_stock_norm(spec), unit);

create table if not exists public.mes_stock_moves (
    id bigint generated always as identity primary key,
    item_id uuid not null references public.mes_stock_items(id) on delete restrict,
    qty numeric not null check (qty <> 0 and abs(qty) < 1000000000),
    move_type text not null check (move_type in ('in','out','adj')),
    reason text not null check (length(reason) between 1 and 50),
    ref text not null default '' check (length(ref) <= 200),
    memo text not null default '' check (length(memo) <= 500),
    line_id uuid references public.order_lines(id) on delete set null,
    dispatch_request_id uuid references public.dispatch_requests(id) on delete set null,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create index if not exists mes_stock_moves_item_idx on public.mes_stock_moves(item_id, created_at desc);
create index if not exists mes_stock_moves_at_idx on public.mes_stock_moves(created_at desc);
-- 취소 발주 잔량은 품목마다 한 번만 입고
create unique index if not exists mes_stock_moves_cancel_in on public.mes_stock_moves(line_id) where reason = '취소 발주 잔량';

-- 작업지시 때 재고에서 쓰기로 한 수량(예약). used_qty = 출고완료로 실제 빠진 양. released_at = 발주 취소로 풀림
create table if not exists public.mes_stock_allocations (
    line_id uuid primary key references public.order_lines(id) on delete cascade,
    item_id uuid not null references public.mes_stock_items(id) on delete restrict,
    qty numeric not null check (qty > 0),
    used_qty numeric not null default 0 check (used_qty >= 0),
    released_at timestamp with time zone,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now(),
    check (used_qty <= qty)
);
create index if not exists mes_stock_allocations_item_idx on public.mes_stock_allocations(item_id);

alter table public.mes_stock_items enable row level security;
alter table public.mes_stock_moves enable row level security;
alter table public.mes_stock_allocations enable row level security;
drop policy if exists mes_stock_items_read on public.mes_stock_items;
create policy mes_stock_items_read on public.mes_stock_items for select to authenticated using (true);
drop policy if exists mes_stock_moves_read on public.mes_stock_moves;
create policy mes_stock_moves_read on public.mes_stock_moves for select to authenticated using (true);
drop policy if exists mes_stock_allocations_read on public.mes_stock_allocations;
create policy mes_stock_allocations_read on public.mes_stock_allocations for select to authenticated using (true);
revoke all on public.mes_stock_items, public.mes_stock_moves, public.mes_stock_allocations from anon, authenticated;
grant select on public.mes_stock_items, public.mes_stock_moves, public.mes_stock_allocations to authenticated;

-- 품목 하나의 재고·예약·가용
create or replace function public.mes_stock_on_hand(p_item uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(sum(qty),0) from public.mes_stock_moves where item_id = p_item $$;
create or replace function public.mes_stock_reserved(p_item uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(sum(qty - used_qty),0) from public.mes_stock_allocations where item_id = p_item and released_at is null $$;

-- 재고 현황(품목마다 재고·예약·가용·최근 움직임)
create or replace function public.list_mes_stock() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'item_name', i.item_name, 'spec', i.spec, 'unit', i.unit, 'kind', i.kind,
      'safety_qty', i.safety_qty, 'note', i.note, 'active', i.active,
      'on_hand', coalesce(m.q, 0), 'reserved', coalesce(a.r, 0),
      'last_at', m.last_at, 'last_type', lm.move_type, 'last_qty', lm.qty, 'last_reason', lm.reason)
      order by i.kind, i.item_name, i.spec), '[]'::jsonb)
    from public.mes_stock_items i
    left join (select item_id, sum(qty) q, max(created_at) last_at from public.mes_stock_moves group by item_id) m on m.item_id = i.id
    left join (select item_id, sum(qty - used_qty) r from public.mes_stock_allocations where released_at is null group by item_id) a on a.item_id = i.id
    left join lateral (select move_type, qty, reason from public.mes_stock_moves x where x.item_id = i.id order by created_at desc, id desc limit 1) lm on true
   where auth.uid() is not null
$$;

-- 품목 등록·수정(관리자·생산관리·영업)
create or replace function public.save_mes_stock_item(p_id uuid, p_item_name text, p_spec text, p_unit text, p_kind text, p_safety_qty numeric, p_note text, p_active boolean) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_id uuid;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if btrim(coalesce(p_item_name,'')) = '' then raise exception '품목명을 입력하세요.'; end if;
  if upper(btrim(coalesce(p_unit,''))) not in ('M','EA','SET') then raise exception '단위는 M·EA·SET 중 하나입니다.'; end if;
  if p_kind not in ('완제품','구매품') then raise exception '구분은 완제품 또는 구매품입니다.'; end if;
  if p_id is null then
    if exists(select from public.mes_stock_items where public.mes_stock_norm(item_name)=public.mes_stock_norm(p_item_name)
               and public.mes_stock_norm(spec)=public.mes_stock_norm(p_spec) and unit=upper(btrim(p_unit))) then
      raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
    end if;
    insert into public.mes_stock_items(item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (btrim(p_item_name), btrim(coalesce(p_spec,'')), upper(btrim(p_unit)), p_kind, coalesce(p_safety_qty,0), btrim(coalesce(p_note,'')), coalesce(p_active,true), actor)
    returning id into v_id;
  else
    -- 이름·규격·단위는 기록이 없을 때만 바꿀 수 있음(예약·입출고가 엉키지 않게)
    if exists(select from public.mes_stock_items i where i.id = p_id and (public.mes_stock_norm(i.item_name)<>public.mes_stock_norm(p_item_name) or public.mes_stock_norm(i.spec)<>public.mes_stock_norm(p_spec) or i.unit<>upper(btrim(p_unit))))
       and (exists(select from public.mes_stock_moves where item_id=p_id) or exists(select from public.mes_stock_allocations where item_id=p_id)) then
      raise exception '입출고 기록이 있는 품목은 품목명·규격·단위를 바꿀 수 없습니다.';
    end if;
    update public.mes_stock_items set item_name=btrim(p_item_name), spec=btrim(coalesce(p_spec,'')), unit=upper(btrim(p_unit)), kind=p_kind,
      safety_qty=coalesce(p_safety_qty,0), note=btrim(coalesce(p_note,'')), active=coalesce(p_active,true)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception '품목이 없습니다.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
end;
$$;

-- 입고·출고·조정 기록. 조정은 p_qty = 세어 본 실제 수량(차이만큼 기록).
-- 출고는 가용(재고 − 예약)을 넘을 수 없음. p_line_id는 취소 발주 잔량 입고 때만.
create or replace function public.record_mes_stock_move(p_item_id uuid, p_type text, p_qty numeric, p_reason text, p_ref text, p_memo text, p_line_id uuid default null) returns bigint
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_on numeric; v_res numeric; v_delta numeric; v_id bigint;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고를 기록할 권한이 없습니다.'; end if;
  if p_type not in ('in','out','adj') then raise exception '잘못된 요청입니다.'; end if;
  if p_qty is null or p_qty < 0 or p_qty >= 1000000000 or (p_type <> 'adj' and p_qty = 0) then raise exception '수량을 확인하세요.'; end if;
  if btrim(coalesce(p_reason,'')) = '' then raise exception '사유를 고르세요.'; end if;
  perform 1 from public.mes_stock_items where id = p_item_id for update;
  if not found then raise exception '재고 품목이 없습니다.'; end if;
  v_on := public.mes_stock_on_hand(p_item_id);
  v_res := public.mes_stock_reserved(p_item_id);
  v_delta := case p_type when 'in' then p_qty when 'out' then -p_qty else p_qty - v_on end;
  if v_delta = 0 then raise exception '실제 수량이 지금 재고와 같습니다(바뀐 것 없음).'; end if;
  if p_type = 'out' and p_qty > v_on - v_res then
    raise exception '가용 재고(재고 % − 예약 %)보다 많이 출고할 수 없습니다.', trim_scale(v_on), trim_scale(v_res);
  end if;
  if p_line_id is not null then
    if p_type <> 'in' or btrim(p_reason) <> '취소 발주 잔량' then raise exception '잘못된 요청입니다.'; end if;
    if not exists(select from public.order_lines l join public.mes_order_cancellations c on c.order_id = l.order_id where l.id = p_line_id) then
      raise exception '취소된 발주서의 품목이 아닙니다.';
    end if;
  end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, line_id, created_by)
  values (p_item_id, v_delta, p_type, btrim(p_reason), btrim(coalesce(p_ref,'')), btrim(coalesce(p_memo,'')), p_line_id, actor)
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception '이미 재고로 넣은 품목입니다.';
end;
$$;

-- 작업지시 → 재고 예약. line_plan[i].stockUse 를 읽어 같은 줄 번호의 작업지시 품목에 예약.
-- 재고 품목은 품목명·규격·단위로 찾는다. 가용보다 많으면 작업지시 전체가 취소된다(다시 불러와 고치게).
create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    select id into v_item from public.mes_stock_items
     where public.mes_stock_norm(item_name)=public.mes_stock_norm(l.item_name)
       and public.mes_stock_norm(spec)=public.mes_stock_norm(l.spec) and unit = upper(l.order_unit)
     for update;
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
    -- 전부 재고로 채우면 만들 것이 없으므로 바로 완료(출고 가능)로 표시
    if v_use >= l.order_qty then
      insert into public.mes_line_ready(line_id, ready_at, ready_by) values (l.id, now(), new.approved_by) on conflict (line_id) do nothing;
    end if;
  end loop;
  return new;
end;
$$;
drop trigger if exists mes_stock_allocate_on_instruct on public.mes_production_approvals;
create trigger mes_stock_allocate_on_instruct
  after insert on public.mes_production_approvals
  for each row execute function public.mes_stock_allocate_on_instruct();

-- 출고완료 → 예약해 둔 수량부터 재고에서 차감(출고 기록)
create or replace function public.mes_stock_consume_on_dispatch() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r record; v_take numeric;
begin
  if new.status = 'dispatched' and old.status is distinct from 'dispatched' then
    for r in
      select a.line_id, a.item_id, a.qty - a.used_qty as left_qty, i.qty as sent, o.order_no, o.customer
        from public.dispatch_request_items i
        join public.mes_stock_allocations a on a.line_id = i.line_id and a.released_at is null and a.qty > a.used_qty
        join public.order_lines l on l.id = i.line_id
        join public.orders o on o.id = l.order_id
       where i.request_id = new.id
       order by a.item_id
       for update of a
    loop
      v_take := least(r.left_qty, r.sent);
      if v_take <= 0 then continue; end if;
      update public.mes_stock_allocations set used_qty = used_qty + v_take where line_id = r.line_id;
      insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, line_id, dispatch_request_id, created_by)
      values (r.item_id, -v_take, 'out', '출고완료', concat_ws(' ', r.order_no, r.customer), r.line_id, new.id, coalesce(new.dispatched_by, auth.uid()));
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists mes_stock_consume_on_dispatch on public.dispatch_requests;
create trigger mes_stock_consume_on_dispatch
  after update of status on public.dispatch_requests
  for each row execute function public.mes_stock_consume_on_dispatch();

-- 발주 취소 → 남은 예약 풀기 / 취소 되돌리기 → 재고가 되면 다시 예약
create or replace function public.mes_stock_release_on_cancel() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r record;
begin
  if tg_op = 'INSERT' then
    update public.mes_stock_allocations a set released_at = now()
     where a.released_at is null and a.line_id in (select id from public.order_lines where order_id = new.order_id);
    return new;
  end if;
  for r in select a.* from public.mes_stock_allocations a join public.order_lines l on l.id = a.line_id
            where l.order_id = old.order_id and a.released_at is not null order by a.item_id loop
    perform 1 from public.mes_stock_items where id = r.item_id for update;
    if public.mes_stock_on_hand(r.item_id) - public.mes_stock_reserved(r.item_id) >= r.qty - r.used_qty then
      update public.mes_stock_allocations set released_at = null where line_id = r.line_id;
    end if;
  end loop;
  return old;
end;
$$;
drop trigger if exists mes_stock_release_on_cancel on public.mes_order_cancellations;
create trigger mes_stock_release_on_cancel
  after insert or delete on public.mes_order_cancellations
  for each row execute function public.mes_stock_release_on_cancel();

-- 입고 대기: 취소된 발주서에서 완료 체크된 품목(아직 출고 안 된 만큼, 재고에서 쓴 몫은 뺌). 아직 넣지 않은 것만.
create or replace function public.list_mes_stock_cancel_candidates() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(x order by x->>'cancelled_at' desc, (x->>'line_no')::int), '[]'::jsonb) from (
    select jsonb_build_object(
      'line_id', l.id, 'line_no', l.line_no, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'cancelled_at', c.cancelled_at,
      'qty', greatest(l.order_qty - coalesce(a.qty,0) - greatest(coalesce(d.sent,0) - coalesce(a.used_qty,0), 0), 0),
      'item_id', (select s.id from public.mes_stock_items s where public.mes_stock_norm(s.item_name)=public.mes_stock_norm(l.item_name)
                   and public.mes_stock_norm(s.spec)=public.mes_stock_norm(l.spec) and s.unit=upper(l.order_unit))) x
      from public.mes_order_cancellations c
      join public.orders o on o.id = c.order_id
      join public.order_lines l on l.order_id = o.id
      join public.mes_line_ready rd on rd.line_id = l.id
      left join public.mes_stock_allocations a on a.line_id = l.id
      left join (select i.line_id, sum(i.qty) sent from public.dispatch_request_items i join public.dispatch_requests r on r.id = i.request_id
                  where r.status = 'dispatched' group by i.line_id) d on d.line_id = l.id
     where auth.uid() is not null
       and not exists(select from public.mes_stock_moves m where m.line_id = l.id and m.reason = '취소 발주 잔량')
       and not exists(select from public.mes_ui_settings u where u.key = 'stock_cancel_skip:'||l.id::text)
  ) t where (x->>'qty')::numeric > 0
$$;

-- 입고 대기에서 "넣지 않음"(재고로 안 넣기로 함) 표시
create or replace function public.skip_mes_stock_cancel_candidate(p_line_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '권한이 없습니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('stock_cancel_skip:'||p_line_id::text, 'true'::jsonb, auth.uid(), now())
  on conflict (key) do nothing;
end;
$$;

revoke all on function public.mes_stock_norm(text) from public, anon;
revoke all on function public.mes_stock_on_hand(uuid) from public, anon;
revoke all on function public.mes_stock_reserved(uuid) from public, anon;
revoke all on function public.list_mes_stock() from public, anon;
revoke all on function public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean) from public, anon;
revoke all on function public.record_mes_stock_move(uuid, text, numeric, text, text, text, uuid) from public, anon;
revoke all on function public.list_mes_stock_cancel_candidates() from public, anon;
revoke all on function public.skip_mes_stock_cancel_candidate(uuid) from public, anon;
revoke all on function public.mes_stock_allocate_on_instruct() from public, anon, authenticated;
revoke all on function public.mes_stock_consume_on_dispatch() from public, anon, authenticated;
revoke all on function public.mes_stock_release_on_cancel() from public, anon, authenticated;
grant execute on function public.mes_stock_norm(text) to authenticated;
grant execute on function public.mes_stock_on_hand(uuid) to authenticated;
grant execute on function public.mes_stock_reserved(uuid) to authenticated;
grant execute on function public.list_mes_stock() to authenticated;
grant execute on function public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean) to authenticated;
grant execute on function public.record_mes_stock_move(uuid, text, numeric, text, text, text, uuid) to authenticated;
grant execute on function public.list_mes_stock_cancel_candidates() to authenticated;
grant execute on function public.skip_mes_stock_cancel_candidate(uuid) to authenticated;
