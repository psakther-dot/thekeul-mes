-- 생산공정 개선 3단계: 작업장·담당공정·작업자(실제 처리자) (2026-12-13, docs/생산공정개선-분석.md)
-- 공정·작업장·사람을 따로 관리한다.
--  - mes_workstations: 작업장(예: 절곡 작업장). 하나의 작업장에 여러 공정(mes_workstation_processes)
--  - mes_workstation_users: 작업장의 공정을 처리할 수 있는 로그인 계정(작업장 공용 태블릿 계정 또는 개인 계정). 한 계정이 여러 작업장 가능
--  - mes_workers: 실제 작업자 이름(로그인 계정이 없어도 됨). mes_workstation_workers: 그 작업장 태블릿에 기본으로 보일 작업자
--    (휴가·대타: 다른 작업장 작업자도 고를 수 있게 화면에서 처리, 4단계)
--  - 실적(production_entries·production_corrections)에 작업장·작업자 칸 추가(비어 있어도 됨 → 기존 실적 그대로)
-- 권한: 조회는 전 직원, 수정은 관리자만. 공정 실적 쓰기(can_write_stage)는 기존 규칙 + "내가 속한 작업장의 담당공정"
-- 작업장·작업자는 실적이 있으면 지울 수 없다(외래키) → 사용 안 함(active=false)으로.
-- 단가·이카운트와 관계없음.

create table if not exists public.mes_workstations (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    sort_order integer not null default 0,
    active boolean not null default true,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_workstations_name_check check (length(btrim(name)) between 1 and 30)
);
create table if not exists public.mes_workstation_processes (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    process_code text not null references public.mes_processes(code),
    primary key (workstation_id, process_code)
);
create table if not exists public.mes_workstation_users (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    primary key (workstation_id, user_id)
);
create index if not exists mes_workstation_users_user_idx on public.mes_workstation_users(user_id);
create table if not exists public.mes_workers (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    sort_order integer not null default 0,
    active boolean not null default true,
    user_id uuid references auth.users(id) on delete set null,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_workers_name_check check (length(btrim(name)) between 1 and 30)
);
create table if not exists public.mes_workstation_workers (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    worker_id uuid not null references public.mes_workers(id) on delete cascade,
    primary key (workstation_id, worker_id)
);
comment on table public.mes_workstations is '작업장. 담당공정은 mes_workstation_processes, 처리 가능한 로그인 계정은 mes_workstation_users, 기본 작업자는 mes_workstation_workers';
comment on table public.mes_workers is '실제 작업자(실적의 처리자). 로그인 계정이 없어도 된다. 실적이 있으면 삭제 대신 active=false';

do $$
declare t text;
begin
  foreach t in array array['mes_workstations','mes_workstation_processes','mes_workstation_users','mes_workers','mes_workstation_workers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- 실적에 작업장·실제 작업자 기록(기존 실적은 비어 있음)
alter table public.production_entries add column if not exists workstation_id uuid references public.mes_workstations(id);
alter table public.production_entries add column if not exists worker_id uuid references public.mes_workers(id);
alter table public.production_corrections add column if not exists workstation_id uuid references public.mes_workstations(id);
alter table public.production_corrections add column if not exists worker_id uuid references public.mes_workers(id);

-- 공정 실적 쓰기 권한: 관리자·생산관리는 모든 공정, 작업자 계정은 담당 공정(profiles.stage, 기존), 그리고 내가 속한 사용 중 작업장의 담당공정
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and (role in ('admin','production') or (role='worker' and stage=s)))
     or exists(select 1 from public.mes_workstation_users u
                 join public.mes_workstations w on w.id=u.workstation_id and w.active
                 join public.mes_workstation_processes p on p.workstation_id=w.id
                where u.user_id=(select auth.uid()) and p.process_code=s)
$$;

-- 작업장·작업자 검사(실적 등록·취소 공용)
create or replace function public.check_mes_work_actor(p_stage text, p_workstation_id uuid, p_worker_id uuid) returns void
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if p_workstation_id is not null then
    if not exists(select 1 from public.mes_workstations where id=p_workstation_id and active) then
      raise exception '사용 중인 작업장이 아닙니다.';
    end if;
    if not exists(select 1 from public.mes_workstation_processes where workstation_id=p_workstation_id and process_code=p_stage) then
      raise exception '이 작업장의 담당공정이 아닙니다.';
    end if;
    if not exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','production'))
       and not exists(select 1 from public.mes_workstation_users where workstation_id=p_workstation_id and user_id=auth.uid()) then
      raise exception '이 작업장으로 처리할 권한이 없습니다.';
    end if;
  end if;
  if p_worker_id is not null and not exists(select 1 from public.mes_workers where id=p_worker_id and active) then
    raise exception '사용 중인 작업자가 아닙니다.';
  end if;
end $$;

-- 실적 등록(작업장·작업자 기록). 수량·권한 검사는 기존 record_production 그대로 쓴다.
create or replace function public.record_production_by(p_line_id uuid, p_stage text, p_qty numeric, p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  v_id := public.record_production(p_line_id, p_stage, p_qty);
  update public.production_entries set workstation_id=p_workstation_id, worker_id=p_worker_id where id=v_id;
  return v_id;
end $$;

-- 실적 취소(작업장·작업자 기록). 검사는 기존 correct_production 그대로.
create or replace function public.correct_production_by(p_line_id uuid, p_stage text, p_qty numeric, p_reason text, p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  v_id := public.correct_production(p_line_id, p_stage, p_qty, p_reason);
  update public.production_corrections set workstation_id=p_workstation_id, worker_id=p_worker_id where id=v_id;
  return v_id;
end $$;

revoke all on function public.check_mes_work_actor(text, uuid, uuid) from public, anon;
revoke all on function public.record_production_by(uuid, text, numeric, uuid, uuid) from public, anon;
revoke all on function public.correct_production_by(uuid, text, numeric, text, uuid, uuid) from public, anon;
grant execute on function public.check_mes_work_actor(text, uuid, uuid) to authenticated;
grant execute on function public.record_production_by(uuid, text, numeric, uuid, uuid) to authenticated;
grant execute on function public.correct_production_by(uuid, text, numeric, text, uuid, uuid) to authenticated;
