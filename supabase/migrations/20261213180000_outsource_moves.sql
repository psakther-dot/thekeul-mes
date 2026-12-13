-- 생산공정 개선 5단계: 도금·도장 등 외주 공정 반출·입고(2026-12-13, docs/생산공정개선-분석.md)
-- 외주 공정(mes_processes.kind='outsource')의 수량 흐름:
--   반출대기 = 앞 공정 완료수량(첫 공정이면 계획수량) − 반출수량
--   처리중   = 반출수량 − 입고수량
--   입고수량 = 그 공정의 생산실적(실적 − 취소). 입고하면 실적이 자동 등록된다(record_production_by).
-- 반출·반출취소만 이 표에 남기고, 입고는 실적 표(production_entries)를 그대로 쓴다 → 생산현황·일보에 이중 입력 없음.
-- 입고 취소는 기존 실적 취소(correct_production_by)를 쓰면 처리중으로 되돌아간다.
-- 예전처럼 외주 공정 실적을 바로 등록한 것도 입고로 보고(반출 없이 입고), 반출 가능 수량 계산에 반영한다.

create table if not exists public.mes_outsource_moves (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references public.order_lines(id) on delete cascade,
  stage text not null references public.mes_processes(code),
  kind text not null check (kind in ('out','out_cancel')),
  qty numeric not null check (qty > 0 and qty = trunc(qty, 3)),
  vendor text,
  note text,
  workstation_id uuid references public.mes_workstations(id) on delete set null,
  worker_id uuid references public.mes_workers(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists mes_outsource_moves_line_idx on public.mes_outsource_moves(line_id, stage);
alter table public.mes_outsource_moves enable row level security;
drop policy if exists mes_outsource_moves_read on public.mes_outsource_moves;
create policy mes_outsource_moves_read on public.mes_outsource_moves for select to authenticated using (true);
-- 쓰기는 아래 함수로만(직접 insert/update/delete 정책 없음)
revoke insert, update, delete on public.mes_outsource_moves from anon, authenticated;
grant select on public.mes_outsource_moves to authenticated;

-- 반출수량(반출 − 반출취소)
create or replace function public.mes_outsource_shipped(p_line_id uuid, p_stage text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(case when kind='out' then qty else -qty end),0)
  from public.mes_outsource_moves where line_id=p_line_id and stage=p_stage
$$;

-- 공통 검사: 외주 공정·권한·수량, 품목 행 잠금. 계획수량을 돌려준다.
create or replace function public.check_mes_outsource(p_line_id uuid, p_stage text, p_qty numeric, p_workstation_id uuid, p_worker_id uuid) returns numeric
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_plan numeric;
begin
  if auth.uid() is null or not public.can_write_stage(p_stage) then
    raise exception '이 공정을 처리할 권한이 없습니다.';
  end if;
  if not exists(select 1 from public.mes_processes where code=p_stage and kind='outsource') then
    raise exception '외주 공정이 아닙니다.';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty, 3) then
    raise exception '수량은 0보다 큰 소수 셋째 자리 이하의 숫자여야 합니다.';
  end if;
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  select l.order_qty / nullif(l.factor, 0) into v_plan
  from public.order_lines l
  join public.line_stages s on s.line_id = l.id and s.stage = p_stage
  where l.id = p_line_id for update of l;
  if v_plan is null then raise exception '해당 품목에 이 공정이 없거나 생산단위 환산이 안 되어 있습니다.'; end if;
  return v_plan;
end $$;

-- 반출: 반출수량 + 이번 수량 ≤ 앞 공정 완료수량(첫 공정이면 계획수량)
create or replace function public.ship_outsource(p_line_id uuid, p_stage text, p_qty numeric, p_vendor text default null, p_note text default null,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_plan numeric; v_prev text; v_cap numeric; v_base numeric; v_id uuid; my_order integer;
  fmt constant text := 'FM999999990.###';
begin
  v_plan := public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  select sort_order into my_order from public.line_stages where line_id=p_line_id and stage=p_stage;
  select stage into v_prev from public.line_stages where line_id=p_line_id and sort_order<my_order order by sort_order desc limit 1;
  v_cap := case when v_prev is null then v_plan else least(v_plan, public.mes_stage_net(p_line_id, v_prev)) end;
  v_base := greatest(public.mes_outsource_shipped(p_line_id, p_stage), public.mes_stage_net(p_line_id, p_stage));
  if v_base + p_qty > v_cap + 1e-9 then
    raise exception '반출할 수 있는 수량은 %입니다(앞 공정 완료 %, 이미 반출 %).',
      trim(to_char(greatest(v_cap - v_base, 0), fmt)), trim(to_char(v_cap, fmt)), trim(to_char(v_base, fmt));
  end if;
  insert into public.mes_outsource_moves(line_id, stage, kind, qty, vendor, note, workstation_id, worker_id, created_by)
  values(p_line_id, p_stage, 'out', p_qty, nullif(btrim(coalesce(p_vendor,'')),''), nullif(btrim(coalesce(p_note,'')),''), p_workstation_id, p_worker_id, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- 반출 취소: 처리중(반출 − 입고) 수량까지만
create or replace function public.cancel_outsource_ship(p_line_id uuid, p_stage text, p_qty numeric, p_reason text,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_open numeric; v_id uuid; fmt constant text := 'FM999999990.###';
begin
  perform public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  if p_reason is null or length(btrim(p_reason)) not between 2 and 500 then
    raise exception '반출 취소 사유를 2자 이상 입력하세요.';
  end if;
  v_open := public.mes_outsource_shipped(p_line_id, p_stage) - public.mes_stage_net(p_line_id, p_stage);
  if p_qty > v_open + 1e-9 then
    raise exception '처리중 수량 %까지만 반출 취소할 수 있습니다.', trim(to_char(greatest(v_open,0), fmt));
  end if;
  insert into public.mes_outsource_moves(line_id, stage, kind, qty, note, workstation_id, worker_id, created_by)
  values(p_line_id, p_stage, 'out_cancel', p_qty, btrim(p_reason), p_workstation_id, p_worker_id, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- 입고: 처리중 수량까지만, 생산실적으로 자동 등록(작업장·처리자 함께)
create or replace function public.receive_outsource(p_line_id uuid, p_stage text, p_qty numeric,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_open numeric; fmt constant text := 'FM999999990.###';
begin
  perform public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  v_open := public.mes_outsource_shipped(p_line_id, p_stage) - public.mes_stage_net(p_line_id, p_stage);
  if p_qty > v_open + 1e-9 then
    raise exception '처리중(반출 후 입고 전) 수량 %까지만 입고할 수 있습니다.', trim(to_char(greatest(v_open,0), fmt));
  end if;
  return public.record_production_by(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
end $$;

-- 4단계 흐름 검사 보완: 앞 공정 실적 취소 때 다음 외주 공정의 반출수량(처리중 포함)보다 적게 못 줄인다
create or replace function public.check_mes_stage_flow(p_line_id uuid, p_stage text, p_delta numeric) returns void
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  my_order integer;
  other text;
  mine numeric;
  v numeric;
  fmt constant text := 'FM999999990.###';
begin
  select sort_order into my_order from public.line_stages where line_id=p_line_id and stage=p_stage;
  if my_order is null then return; end if;
  mine := public.mes_stage_net(p_line_id, p_stage);
  if p_delta > 0 then
    select stage into other from public.line_stages where line_id=p_line_id and sort_order<my_order order by sort_order desc limit 1;
    if other is null then return; end if;
    v := public.mes_stage_net(p_line_id, other);
    if mine + p_delta > v + 1e-9 then
      raise exception '앞 공정(%)이 완료한 수량 %까지만 완료할 수 있습니다(지금 % 완료, 더 가능한 수량 %).',
        coalesce((select name from public.mes_processes where code=other),other), trim(to_char(v,fmt)), trim(to_char(mine,fmt)), trim(to_char(greatest(v-mine,0),fmt));
    end if;
  else
    select stage into other from public.line_stages where line_id=p_line_id and sort_order>my_order order by sort_order limit 1;
    if other is null then return; end if;
    -- 다음 공정이 외주면 반출한 수량(업체로 나간 물건)도 지켜야 한다
    v := greatest(public.mes_stage_net(p_line_id, other), public.mes_outsource_shipped(p_line_id, other));
    if mine + p_delta < v - 1e-9 then
      raise exception '다음 공정(%)이 이미 %만큼 완료했거나 반출해서 그보다 적게 취소할 수 없습니다. 다음 공정부터 취소하세요.',
        coalesce((select name from public.mes_processes where code=other),other), trim(to_char(v,fmt));
    end if;
  end if;
end $$;

revoke all on function public.mes_outsource_shipped(uuid, text) from public, anon;
revoke all on function public.check_mes_outsource(uuid, text, numeric, uuid, uuid) from public, anon, authenticated;
revoke all on function public.ship_outsource(uuid, text, numeric, text, text, uuid, uuid) from public, anon;
revoke all on function public.cancel_outsource_ship(uuid, text, numeric, text, uuid, uuid) from public, anon;
revoke all on function public.receive_outsource(uuid, text, numeric, uuid, uuid) from public, anon;
grant execute on function public.mes_outsource_shipped(uuid, text) to authenticated;
grant execute on function public.ship_outsource(uuid, text, numeric, text, text, uuid, uuid) to authenticated;
grant execute on function public.cancel_outsource_ship(uuid, text, numeric, text, uuid, uuid) to authenticated;
grant execute on function public.receive_outsource(uuid, text, numeric, uuid, uuid) to authenticated;
