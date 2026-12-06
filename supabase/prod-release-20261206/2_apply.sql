-- 운영 DB 반영 묶음 (2026-12-06). supabase/migrations 의 아래 6개 파일을 순서대로 이어 붙인 것(내용 수정 없음).
-- 실행은 apply-prod.ps1 로 한다: psql --single-transaction 으로 전부 성공하거나 전부 취소된다.
-- 대상: 운영 Supabase. 테스트 DB 또는 이미 반영된 DB에서는 아래 안전장치가 멈춘다.
--   20261206090000_production_manager_role
--   20261206120000_work_queue
--   20261206150000_work_queue_remove_return
--   20261206170000_work_queue_send
--   20261206190000_production_daily
--   20261206210000_order_edit

do $$
begin
  if exists(select from auth.users where email='admin@local.test') then
    raise exception '테스트 DB입니다(admin@local.test 있음). 운영 DB 주소인지 확인하세요.';
  end if;
  if to_regclass('public.mes_work_plans') is not null or to_regclass('public.mes_order_edit_history') is not null then
    raise exception '이미 반영된 DB입니다. 다시 실행하지 마세요.';
  end if;
end $$;

-- ===================== 20261206090000_production_manager_role.sql =====================
-- 생산관리(production) 권한 추가
-- 생산관리: 모든 공정(절단·절곡·용접·도금·도장·포밍)의 생산실적 등록·수정 가능.
--           영업 기능(주문서 입력·출고 변경 등)과 관리자 기능은 없음. 담당 공정(stage)은 비워 둔다.

-- 1) profiles.role에 'production' 허용
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['admin'::text, 'sales'::text, 'production'::text, 'worker'::text]));

-- 2) 공정 실적 쓰기 권한: 관리자·생산관리는 모든 공정, 작업자는 담당 공정만
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and (role in ('admin','production') or (role='worker' and stage=s)))
$$;

-- ===================== 20261206120000_work_queue.sql =====================
-- 작업대기(작업공정 지정 → 작업지시) 기능
-- 흐름: 주문서(발주서) 등록(mes_sales_orders) → 작업대기(공정 지정·중간 저장) → 작업지시(orders/order_lines/line_stages 생성) → 작업지시서
-- 권한: 관리자(admin)·생산관리(production)·영업(sales)만. 현장 작업자(worker)는 접근 불가.
-- 단가·금액: 작업대기 RPC는 단가를 돌려주지 않는다(기존 단가 조회 권한 정책 유지). 단가는 작업지시 때 기존과 같이 line_prices에만 저장.
-- 기존 '생산 승인 관리'(approve_mes_sales_production)는 그대로 두며, 같은 mes_production_approvals를 쓰므로 어느 쪽으로든 한 번만 작업지시된다.

create or replace function public.can_plan_work() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and role in ('admin','production','sales'))
$$;

-- 작업지시 전 공정 지정 임시 저장(발주서당 1건). lines: 품목 순서대로
-- [{stages:[...], none:bool, productionUnit, factor, note, stageNotes:{cut:'..'}}]
create table if not exists public.mes_work_plans (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    sales_revision integer not null,
    lines jsonb not null default '[]'::jsonb,
    saved_by uuid not null references auth.users(id),
    saved_at timestamp with time zone not null default now(),
    constraint mes_work_plans_lines_array check (jsonb_typeof(lines)='array')
);

-- 저장·작업지시 이력
create table if not exists public.mes_work_plan_history (
    id bigint generated always as identity primary key,
    sales_order_id uuid not null references public.mes_sales_orders(id) on delete cascade,
    action text not null check (action in ('save','instruct')),
    sales_revision integer not null,
    lines jsonb not null,
    production_order_id uuid references public.orders(id),
    actor uuid not null references auth.users(id),
    acted_at timestamp with time zone not null default now()
);
create index if not exists mes_work_plan_history_order_idx on public.mes_work_plan_history(sales_order_id, acted_at desc);

-- 작업지시 후 품목별 작업 특이사항·공정별 코멘트(현장 작업지시서에 표시)
create table if not exists public.line_work_notes (
    line_id uuid primary key references public.order_lines(id) on delete cascade,
    note text not null default '',
    stage_notes jsonb not null default '{}'::jsonb,
    constraint line_work_notes_note_len check (length(note)<=1000),
    constraint line_work_notes_stage_notes_obj check (jsonb_typeof(stage_notes)='object')
);

alter table public.mes_work_plans enable row level security;
alter table public.mes_work_plan_history enable row level security;
alter table public.line_work_notes enable row level security;

drop policy if exists mes_work_plans_read on public.mes_work_plans;
create policy mes_work_plans_read on public.mes_work_plans for select to authenticated using (public.can_plan_work());
drop policy if exists mes_work_plan_history_read on public.mes_work_plan_history;
create policy mes_work_plan_history_read on public.mes_work_plan_history for select to authenticated using (public.can_plan_work());
drop policy if exists line_work_notes_read on public.line_work_notes;
create policy line_work_notes_read on public.line_work_notes for select to authenticated using (public.can_read());

revoke all on public.mes_work_plans, public.mes_work_plan_history, public.line_work_notes from anon, authenticated;
grant select on public.mes_work_plans, public.mes_work_plan_history, public.line_work_notes to authenticated;

-- 품목 1건의 공정 계획 검사. 반환: 'unset'(미지정) | 'none'(공정 없음) | 'set'(지정). 형식 오류는 예외.
create or replace function public.mes_work_plan_line_state(p jsonb, p_line integer) returns text
    language plpgsql immutable
    set search_path to ''
    as $$
declare
  st text[];
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'unset'; end if;
  if p ? 'stages' and jsonb_typeof(p->'stages') <> 'array' then raise exception '%번 품목: 공정 형식 오류', p_line; end if;
  select coalesce(array_agg(value order by n), '{}') into st
    from jsonb_array_elements_text(coalesce(p->'stages','[]'::jsonb)) with ordinality as x(value,n);
  if cardinality(st) > 6 or not st <@ array['cut','bend','weld','plate','paint','form']::text[]
     or cardinality(st) <> (select count(distinct v) from unnest(st) as s(v)) then
    raise exception '%번 품목: 공정 선택 오류', p_line;
  end if;
  if length(coalesce(p->>'note','')) > 1000 then raise exception '%번 품목: 작업 특이사항은 1000자 이내', p_line; end if;
  if p ? 'stageNotes' then
    if jsonb_typeof(p->'stageNotes') <> 'object' then raise exception '%번 품목: 공정 코멘트 형식 오류', p_line; end if;
    for k in select jsonb_object_keys(p->'stageNotes') loop
      if k not in ('cut','bend','weld','plate','paint','form') or length(coalesce(p->'stageNotes'->>k,'')) > 500 then
        raise exception '%번 품목: 공정 코멘트 오류', p_line;
      end if;
    end loop;
  end if;
  if coalesce((p->>'none')::boolean, false) then
    if cardinality(st) > 0 then raise exception '%번 품목: 공정 없음과 공정을 함께 지정할 수 없습니다', p_line; end if;
    return 'none';
  end if;
  return case when cardinality(st) > 0 then 'set' else 'unset' end;
end;
$$;

-- 작업대기 목록: 작업지시(생산 승인) 전이고 삭제요청이 없는 발주서. 단가 제외.
create or replace function public.list_mes_work_queue() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '작업대기 조회 권한이 없습니다.'; end if;
  select coalesce(jsonb_agg(row_data order by due nulls last, order_no), '[]'::jsonb) into result
  from (
    select s.order_no, nullif(s.header->>'due','') as due,
      jsonb_build_object(
        'id', s.id, 'order_no', s.order_no, 'revision', s.revision, 'updated_at', s.updated_at,
        'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
        'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
        'line_count', jsonb_array_length(s.lines),
        'set_count', (select count(*) from jsonb_array_elements(case when p.sales_revision=s.revision then p.lines else '[]'::jsonb end) with ordinality as x(v,n)
                       where n <= jsonb_array_length(s.lines) and (jsonb_array_length(coalesce(v->'stages','[]'::jsonb))>0 or coalesce((v->>'none')::boolean,false))),
        'saved_at', p.saved_at, 'plan_stale', p.sales_order_id is not null and p.sales_revision<>s.revision
      ) as row_data
    from public.mes_sales_orders s
    left join public.mes_work_plans p on p.sales_order_id=s.id
    where not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
      and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
      and jsonb_typeof(s.lines)='array'
  ) q;
  return result;
end;
$$;

-- 작업대기 상세: 품목(단가 제외) + 저장된 공정 계획 + 품목코드별 기본 공정 템플릿
create or replace function public.get_mes_work_order(p_order_id uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  s public.mes_sales_orders;
  p public.mes_work_plans;
  appr public.mes_production_approvals;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '작업대기 조회 권한이 없습니다.'; end if;
  select * into s from public.mes_sales_orders where id=p_order_id;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  select * into p from public.mes_work_plans where sales_order_id=p_order_id;
  select * into appr from public.mes_production_approvals where sales_order_id=p_order_id;
  return jsonb_build_object(
    'id', s.id, 'order_no', s.order_no, 'revision', s.revision,
    'header', jsonb_build_object('customer', s.header->>'customer', 'project', s.header->>'project',
      'date', s.header->>'date', 'due', s.header->>'due', 'remark', s.header->>'remark', 'address', s.header->>'address'),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object(
        'code', v->>'code', 'name', v->>'name', 'spec', v->>'spec', 'thickness', v->>'thickness',
        'weight', v->>'weight', 'unit', v->>'unit', 'qty', v->>'qty', 'due', v->>'due', 'note', v->>'note',
        'template', (select jsonb_build_object('production_unit', t.production_unit, 'factor', t.factor, 'stages', to_jsonb(t.stages))
                     from public.mes_production_templates t where t.product_code=nullif(btrim(coalesce(v->>'code','')),''))
      ) order by n), '[]'::jsonb) from jsonb_array_elements(s.lines) with ordinality as x(v,n)),
    'plan', case when p.sales_order_id is null then null else jsonb_build_object(
      'lines', p.lines, 'revision', p.sales_revision, 'saved_at', p.saved_at,
      'saved_by', (select display_name from public.profiles where user_id=p.saved_by)) end,
    'instructed', case when appr.sales_order_id is null then null else jsonb_build_object(
      'production_order_id', appr.production_order_id, 'approved_at', appr.approved_at,
      'approved_by', (select display_name from public.profiles where user_id=appr.approved_by)) end
  );
end;
$$;

-- 중간 저장: 일부 품목만 지정해도 저장 가능. 작업지시 전에만.
create or replace function public.save_mes_work_plan(p_order_id uuid, p_revision integer, p_lines jsonb) returns timestamp with time zone
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  s public.mes_sales_orders;
  i integer;
  saved timestamp with time zone := now();
begin
  if actor is null or not public.can_plan_work() then raise exception '작업공정 저장 권한이 없습니다.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text,0));
  select * into s from public.mes_sales_orders where id=p_order_id for update;
  if not found or s.revision <> p_revision then raise exception '발주서가 변경되었습니다. 다시 불러오세요.'; end if;
  if exists(select from public.mes_production_approvals where sales_order_id=p_order_id) then raise exception '이미 작업지시된 발주서입니다.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) <> jsonb_array_length(s.lines) then
    raise exception '품목 수가 맞지 않습니다. 다시 불러오세요.';
  end if;
  for i in 0..jsonb_array_length(p_lines)-1 loop
    perform public.mes_work_plan_line_state(p_lines->i, i+1);
  end loop;
  insert into public.mes_work_plans(sales_order_id, sales_revision, lines, saved_by, saved_at)
    values(p_order_id, p_revision, p_lines, actor, saved)
    on conflict (sales_order_id) do update set sales_revision=excluded.sales_revision, lines=excluded.lines, saved_by=excluded.saved_by, saved_at=excluded.saved_at;
  insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
    values(p_order_id, 'save', p_revision, p_lines, actor);
  return saved;
end;
$$;

-- 작업지시: 모든 품목 지정(공정 또는 공정 없음) 검증 → 작업지시서(orders/order_lines/line_stages/line_prices) 생성을 한 트랜잭션으로.
-- 같은 내용으로 다시 호출(중복 클릭)하면 새로 만들지 않고 기존 작업지시서 id를 돌려준다.
create or replace function public.instruct_mes_work_order(p_order_id uuid, p_revision integer, p_lines jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  s public.mes_sales_orders;
  prior public.mes_production_approvals;
  work_id uuid;
  new_line uuid;
  item jsonb;
  plan jsonb;
  state text;
  stages text[];
  source_unit text;
  work_unit text;
  ratio numeric;
  quantity numeric;
  price numeric;
  i integer;
  missing text[] := '{}';
  notes jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업지시 권한이 없습니다.'; end if;
  if p_order_id is null or p_revision is null then raise exception '잘못된 요청입니다.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text,0));
  select * into s from public.mes_sales_orders where id=p_order_id for update;
  if not found or s.revision <> p_revision then raise exception '발주서가 변경되었습니다. 다시 불러오세요.'; end if;
  select * into prior from public.mes_production_approvals where sales_order_id=p_order_id;
  if found then
    if prior.sales_revision=p_revision and prior.line_plan=p_lines then return prior.production_order_id; end if;
    raise exception '이미 작업지시된 발주서입니다.';
  end if;
  if exists(select from public.mes_order_delete_requests where order_id=p_order_id) then raise exception '삭제 요청된 발주서입니다.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(s.lines) is distinct from 'array'
     or jsonb_array_length(s.lines) not between 1 and 1000 or jsonb_array_length(p_lines) <> jsonb_array_length(s.lines) then
    raise exception '품목 수가 맞지 않습니다. 다시 불러오세요.';
  end if;
  for i in 0..jsonb_array_length(p_lines)-1 loop
    if public.mes_work_plan_line_state(p_lines->i, i+1) = 'unset' then missing := missing || (i+1)::text; end if;
  end loop;
  if cardinality(missing) > 0 then
    raise exception '공정이 지정되지 않은 품목이 있습니다: %번', array_to_string(missing, ', ');
  end if;
  if exists(select from public.orders where order_no=s.order_no) then
    raise exception '같은 발주번호의 작업지시서가 이미 있습니다(%). 관리자 확인이 필요합니다.', s.order_no;
  end if;

  insert into public.orders(order_no,customer,project,due_date,customer_contact,our_contact,
      order_remark,special_note,freight_terms,site_address)
  values(s.order_no, s.header->>'customer', coalesce(s.header->>'project',''),
     nullif(s.header->>'due','')::date, s.header->>'customerContact', s.header->>'ourContact',
     s.header->>'remark', '', s.header->>'freight', s.header->>'address')
  returning id into work_id;

  for i in 0..jsonb_array_length(s.lines)-1 loop
    item := s.lines->i;
    plan := p_lines->i;
    state := public.mes_work_plan_line_state(plan, i+1);
    select coalesce(array_agg(value order by n), '{}') into stages
      from jsonb_array_elements_text(coalesce(plan->'stages','[]'::jsonb)) with ordinality as x(value,n);
    source_unit := upper(btrim(coalesce(item->>'unit','')));
    work_unit := upper(btrim(coalesce(nullif(plan->>'productionUnit',''), item->>'unit','')));
    ratio := coalesce(nullif(plan->>'factor','')::numeric, case when work_unit=source_unit then 1 end);
    quantity := (item->>'qty')::numeric;
    price := (item->>'price')::numeric;
    if source_unit not in ('M','EA','SET') or work_unit not in ('M','EA','SET')
       or ratio is null or ratio <= 0 or ratio >= 1000000000 or (source_unit=work_unit and ratio<>1)
       or quantity is null or quantity<=0 or quantity>=1000000000
       or price is null or price<0 or price>=1000000000000
       or btrim(coalesce(item->>'name',''))='' then
      raise exception '%번 품목: 수량·단위·환산값을 확인하세요.', i+1;
    end if;
    insert into public.order_lines(order_id,line_no,item_name,spec,thickness,order_qty,order_unit,
        production_unit,factor,item_weight,item_note)
    values(work_id,i+1,item->>'name',coalesce(item->>'spec',''),coalesce(item->>'thickness',''),
      quantity,source_unit,work_unit,ratio,item->>'weight',item->>'note')
    returning id into new_line;
    if state = 'set' then
      insert into public.line_stages(line_id,stage,sort_order)
        select new_line,value,n::integer from unnest(stages) with ordinality as x(value,n);
    end if;
    insert into public.line_prices(line_id,unit_price,amount) values(new_line,price,round(quantity*price));
    notes := coalesce((select jsonb_object_agg(k, btrim(v)) from jsonb_each_text(coalesce(plan->'stageNotes','{}'::jsonb)) as e(k,v)
                       where btrim(v)<>'' and k = any(stages)), '{}'::jsonb);
    if btrim(coalesce(plan->>'note',''))<>'' or notes <> '{}'::jsonb then
      insert into public.line_work_notes(line_id,note,stage_notes) values(new_line, btrim(coalesce(plan->>'note','')), notes);
    end if;
  end loop;

  insert into public.mes_production_approvals(sales_order_id,production_order_id,sales_revision,approved_by,work_note,line_plan)
    values(p_order_id,work_id,p_revision,actor,'',p_lines);
  insert into public.mes_work_plans(sales_order_id, sales_revision, lines, saved_by, saved_at)
    values(p_order_id, p_revision, p_lines, actor, now())
    on conflict (sales_order_id) do update set sales_revision=excluded.sales_revision, lines=excluded.lines, saved_by=excluded.saved_by, saved_at=excluded.saved_at;
  insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, production_order_id, actor)
    values(p_order_id, 'instruct', p_revision, p_lines, work_id, actor);
  return work_id;
end;
$$;

revoke all on function public.can_plan_work() from public, anon;
revoke all on function public.mes_work_plan_line_state(jsonb, integer) from public, anon;
revoke all on function public.list_mes_work_queue() from public, anon;
revoke all on function public.get_mes_work_order(uuid) from public, anon;
revoke all on function public.save_mes_work_plan(uuid, integer, jsonb) from public, anon;
revoke all on function public.instruct_mes_work_order(uuid, integer, jsonb) from public, anon;
grant execute on function public.can_plan_work() to authenticated;
grant execute on function public.mes_work_plan_line_state(jsonb, integer) to authenticated;
grant execute on function public.list_mes_work_queue() to authenticated;
grant execute on function public.get_mes_work_order(uuid) to authenticated;
grant execute on function public.save_mes_work_plan(uuid, integer, jsonb) to authenticated;
grant execute on function public.instruct_mes_work_order(uuid, integer, jsonb) to authenticated;

-- ===================== 20261206150000_work_queue_remove_return.sql =====================
-- 작업대기 추가 기능
-- 1) 작업대기 목록에서 발주서 삭제(숨김) / 되살리기
--    발주서(mes_sales_orders) 자체는 지우지 않는다(이카운트 전송 기록과 연결될 수 있어서). 작업대기 목록에서만 빠지고, '삭제됨'에서 되살릴 수 있다.
--    삭제된 발주서는 저장·작업지시가 막힌다(기존 '생산 승인 관리'로도 막힘).
-- 2) 발주서 조회(작업지시서) → 작업대기로 되돌리기
--    작업대기에서 작업지시한 발주서만, 아직 아무 작업도 안 된 경우(생산 실적·출고요청·출고 처리·재고 이동·변경 요청·첨부파일 없음)에만 된다.
--    작업지시서(orders/order_lines/line_stages/line_prices/line_work_notes)와 작업지시 기록(mes_production_approvals)을 지우고,
--    작업대기에 저장해 둔 공정 지정(mes_work_plans)은 그대로 남겨 다시 고치거나 작업지시할 수 있게 한다.
-- 권한: 작업대기와 같다(관리자·생산관리·영업).

-- 이력 종류 추가: remove(작업대기 삭제), restore(되살리기), return(작업대기로 되돌리기)
alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_action_check;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_action_check
  check (action in ('save','instruct','remove','restore','return'));
-- 작업지시서를 되돌려 지워도 이력은 남도록
alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_production_order_id_fkey;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_production_order_id_fkey
  foreign key (production_order_id) references public.orders(id) on delete set null;
alter table public.mes_work_plan_history add column if not exists memo text;

create table if not exists public.mes_work_queue_removals (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    removed_by uuid not null references auth.users(id),
    removed_at timestamp with time zone not null default now()
);
alter table public.mes_work_queue_removals enable row level security;
drop policy if exists mes_work_queue_removals_read on public.mes_work_queue_removals;
create policy mes_work_queue_removals_read on public.mes_work_queue_removals for select to authenticated using (public.can_plan_work());
revoke all on public.mes_work_queue_removals from anon, authenticated;
grant select on public.mes_work_queue_removals to authenticated;

-- 삭제된 발주서는 저장·작업지시 금지(어느 경로로든)
create or replace function public.guard_mes_work_queue_removed() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if exists(select from public.mes_work_queue_removals where sales_order_id=new.sales_order_id) then
    raise exception '작업대기에서 삭제된 발주서입니다. 되살린 뒤 진행하세요.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_mes_work_queue_removed() from public, anon, authenticated;
drop trigger if exists mes_work_plans_removed_guard on public.mes_work_plans;
create trigger mes_work_plans_removed_guard before insert or update on public.mes_work_plans
  for each row execute function public.guard_mes_work_queue_removed();
drop trigger if exists mes_production_approvals_removed_guard on public.mes_production_approvals;
create trigger mes_production_approvals_removed_guard before insert on public.mes_production_approvals
  for each row execute function public.guard_mes_work_queue_removed();

-- 작업대기 목록: 삭제된 발주서도 removed_at을 붙여 돌려준다(화면의 '삭제됨'에서 되살리기용)
create or replace function public.list_mes_work_queue() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '작업대기 조회 권한이 없습니다.'; end if;
  select coalesce(jsonb_agg(row_data order by due nulls last, order_no), '[]'::jsonb) into result
  from (
    select s.order_no, nullif(s.header->>'due','') as due,
      jsonb_build_object(
        'id', s.id, 'order_no', s.order_no, 'revision', s.revision, 'updated_at', s.updated_at,
        'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
        'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
        'line_count', jsonb_array_length(s.lines),
        'set_count', (select count(*) from jsonb_array_elements(case when p.sales_revision=s.revision then p.lines else '[]'::jsonb end) with ordinality as x(v,n)
                       where n <= jsonb_array_length(s.lines) and (jsonb_array_length(coalesce(v->'stages','[]'::jsonb))>0 or coalesce((v->>'none')::boolean,false))),
        'saved_at', p.saved_at, 'plan_stale', p.sales_order_id is not null and p.sales_revision<>s.revision,
        'removed_at', r.removed_at
      ) as row_data
    from public.mes_sales_orders s
    left join public.mes_work_plans p on p.sales_order_id=s.id
    left join public.mes_work_queue_removals r on r.sales_order_id=s.id
    where not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
      and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
      and jsonb_typeof(s.lines)='array'
  ) q;
  return result;
end;
$$;

-- 작업대기에서 삭제(숨김). 결과: {"done":[발주번호...], "failed":[{"order_no","reason"}...]}
create or replace function public.remove_mes_work_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  s public.mes_sales_orders;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기 삭제 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '삭제할 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if exists(select from public.mes_production_approvals where sales_order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '이미 작업지시됨'); continue;
    end if;
    if exists(select from public.mes_work_queue_removals where sales_order_id=oid) then done := done || to_jsonb(s.order_no); continue; end if;
    insert into public.mes_work_queue_removals(sales_order_id, removed_by) values(oid, actor);
    insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
      values(oid, 'remove', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
    done := done || to_jsonb(s.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

-- 삭제한 발주서를 작업대기로 되살리기
create or replace function public.restore_mes_work_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  s public.mes_sales_orders;
  done jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '되살릴 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then continue; end if;
    delete from public.mes_work_queue_removals where sales_order_id=oid;
    if found then
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
        values(oid, 'restore', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
      done := done || to_jsonb(s.order_no);
    end if;
  end loop;
  return jsonb_build_object('done', done, 'failed', '[]'::jsonb);
end;
$$;

-- 작업지시서(orders.id)를 작업대기로 되돌리기. 발주서마다 따로 처리(하나가 안 돼도 나머지는 진행).
create or replace function public.return_mes_orders_to_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  o public.orders;
  a public.mes_production_approvals;
  reason text;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기로 되돌릴 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '되돌릴 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    select * into o from public.orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '작업지시서 없음'); continue; end if;
    select * into a from public.mes_production_approvals where production_order_id=oid;
    if not found then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '주문서 입력으로 만든 발주서가 아님(이전 자료)'); continue;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.sales_order_id::text,0));
    perform 1 from public.orders where id=oid for update;
    reason := case
      when exists(select from public.production_entries e join public.order_lines l on l.id=e.line_id where l.order_id=oid)
        or exists(select from public.production_corrections c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '생산 실적 있음'
      when exists(select from public.dispatch_request_items d join public.order_lines l on l.id=d.line_id where l.order_id=oid)
        or exists(select from public.dispatch_request_additions d join public.order_lines l on l.id=d.line_id where l.order_id=oid) then '출고요청 있음'
      when o.shipment_status<>'in_progress' or exists(select from public.order_shipment_status_history h where h.order_id=oid) then '출고 처리 이력 있음'
      when exists(select from public.stock_movements m join public.order_lines l on l.id=m.line_id where l.order_id=oid) then '재고 이동 기록 있음'
      when exists(select from public.mes_production_changes c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '공정 변경 요청 이력 있음'
      when exists(select from public.order_attachments t where t.order_id=oid) then '첨부파일 있음'
      when exists(select from public.mes_order_delete_requests d where d.order_id=a.sales_order_id) then '삭제 요청된 발주서'
      else null end;
    if reason is not null then failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', reason); continue; end if;
    -- 작업지시 기록을 먼저 지워야 잠금 장치(guard_approved_production_order_changes)가 작업지시서 삭제를 허용한다
    begin
      delete from public.mes_production_approvals where production_order_id=oid;
      delete from public.orders where id=oid; -- 품목·공정·단가·특이사항은 함께 지워짐(on delete cascade)
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor, memo)
        values(a.sales_order_id, 'return', a.sales_revision, a.line_plan, actor, '작업지시서 '||o.order_no||' 삭제 후 작업대기로');
      done := done || to_jsonb(o.order_no);
    exception when others then -- 이 발주서만 원래대로 두고 다음 발주서 계속
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '연결된 기록이 있어 되돌릴 수 없음('||sqlerrm||')');
    end;
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.remove_mes_work_queue(uuid[]), public.restore_mes_work_queue(uuid[]), public.return_mes_orders_to_queue(uuid[]) from public, anon;
grant execute on function public.remove_mes_work_queue(uuid[]), public.restore_mes_work_queue(uuid[]), public.return_mes_orders_to_queue(uuid[]) to authenticated;

-- ===================== 20261206170000_work_queue_send.sql =====================
-- 흐름 변경: 발주서 등록 → 발주서 조회(작업지시 전) → 선택해서 '작업대기로' → 작업대기(공정 지정) → 작업지시
-- 새로 등록한 발주서는 바로 작업대기에 들어가지 않고, 발주서 조회에서 '작업대기로' 보낸 것만 작업대기에 보인다.
-- 권한: 작업대기와 같다(관리자·생산관리·영업). 단가는 돌려주지 않는다.

alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_action_check;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_action_check
  check (action in ('save','instruct','remove','restore','return','queue'));

-- 작업대기로 보낸 발주서
create table if not exists public.mes_work_queue_entries (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    sent_by uuid not null references auth.users(id),
    sent_at timestamp with time zone not null default now()
);
alter table public.mes_work_queue_entries enable row level security;
drop policy if exists mes_work_queue_entries_read on public.mes_work_queue_entries;
create policy mes_work_queue_entries_read on public.mes_work_queue_entries for select to authenticated using (public.can_plan_work());
revoke all on public.mes_work_queue_entries from anon, authenticated;
grant select on public.mes_work_queue_entries to authenticated;

-- 작업대기 목록: 작업대기로 보낸 발주서(삭제한 것은 removed_at 표시)만
create or replace function public.list_mes_work_queue() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '작업대기 조회 권한이 없습니다.'; end if;
  select coalesce(jsonb_agg(row_data order by due nulls last, order_no), '[]'::jsonb) into result
  from (
    select s.order_no, nullif(s.header->>'due','') as due,
      jsonb_build_object(
        'id', s.id, 'order_no', s.order_no, 'revision', s.revision, 'updated_at', s.updated_at,
        'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
        'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
        'line_count', jsonb_array_length(s.lines),
        'set_count', (select count(*) from jsonb_array_elements(case when p.sales_revision=s.revision then p.lines else '[]'::jsonb end) with ordinality as x(v,n)
                       where n <= jsonb_array_length(s.lines) and (jsonb_array_length(coalesce(v->'stages','[]'::jsonb))>0 or coalesce((v->>'none')::boolean,false))),
        'saved_at', p.saved_at, 'plan_stale', p.sales_order_id is not null and p.sales_revision<>s.revision,
        'removed_at', r.removed_at, 'sent_at', e.sent_at
      ) as row_data
    from public.mes_sales_orders s
    left join public.mes_work_plans p on p.sales_order_id=s.id
    left join public.mes_work_queue_removals r on r.sales_order_id=s.id
    left join public.mes_work_queue_entries e on e.sales_order_id=s.id
    where (e.sales_order_id is not null or r.sales_order_id is not null)
      and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
      and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
      and jsonb_typeof(s.lines)='array'
  ) q;
  return result;
end;
$$;

-- 발주서 조회용: 작업지시 전 발주서(작업대기로 보냈는지 함께). 작업대기에서 삭제한 것·삭제 요청된 것은 제외. 단가 제외.
create or replace function public.list_mes_unissued_orders() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'order_no', s.order_no,
      'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
      'po', coalesce(s.header->>'po',''), 'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
      'line_count', jsonb_array_length(s.lines),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', v->>'name', 'spec', v->>'spec') order by n), '[]'::jsonb)
                from jsonb_array_elements(s.lines) with ordinality as x(v,n)),
      'queued_at', e.sent_at
    ) order by s.order_no desc), '[]'::jsonb) into result
  from public.mes_sales_orders s
  left join public.mes_work_queue_entries e on e.sales_order_id=s.id
  where jsonb_typeof(s.lines)='array'
    and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
    and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
    and not exists(select from public.mes_work_queue_removals r where r.sales_order_id=s.id);
  return result;
end;
$$;

-- 발주서 조회에서 작업지시 전 발주서를 작업대기로 보내기. 결과: {"done":[발주번호], "failed":[{"order_no","reason"}]}
create or replace function public.send_mes_orders_to_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  s public.mes_sales_orders;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기로 보낼 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '작업대기로 보낼 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if exists(select from public.mes_production_approvals where sales_order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '이미 작업지시됨'); continue;
    end if;
    if exists(select from public.mes_order_delete_requests where order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '삭제 요청된 발주서'); continue;
    end if;
    if exists(select from public.mes_work_queue_entries where sales_order_id=oid) then done := done || to_jsonb(s.order_no); continue; end if;
    insert into public.mes_work_queue_entries(sales_order_id, sent_by) values(oid, actor);
    insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
      values(oid, 'queue', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
    done := done || to_jsonb(s.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

-- 작업지시서 → 작업대기 되돌리기: 되돌린 발주서는 작업대기 목록에 바로 보이도록 '보낸 발주서'로 기록 (나머지는 20261206150000과 같음)
create or replace function public.return_mes_orders_to_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  o public.orders;
  a public.mes_production_approvals;
  reason text;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기로 되돌릴 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '되돌릴 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    select * into o from public.orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '작업지시서 없음'); continue; end if;
    select * into a from public.mes_production_approvals where production_order_id=oid;
    if not found then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '주문서 입력으로 만든 발주서가 아님(이전 자료)'); continue;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.sales_order_id::text,0));
    perform 1 from public.orders where id=oid for update;
    reason := case
      when exists(select from public.production_entries e join public.order_lines l on l.id=e.line_id where l.order_id=oid)
        or exists(select from public.production_corrections c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '생산 실적 있음'
      when exists(select from public.dispatch_request_items d join public.order_lines l on l.id=d.line_id where l.order_id=oid)
        or exists(select from public.dispatch_request_additions d join public.order_lines l on l.id=d.line_id where l.order_id=oid) then '출고요청 있음'
      when o.shipment_status<>'in_progress' or exists(select from public.order_shipment_status_history h where h.order_id=oid) then '출고 처리 이력 있음'
      when exists(select from public.stock_movements m join public.order_lines l on l.id=m.line_id where l.order_id=oid) then '재고 이동 기록 있음'
      when exists(select from public.mes_production_changes c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '공정 변경 요청 이력 있음'
      when exists(select from public.order_attachments t where t.order_id=oid) then '첨부파일 있음'
      when exists(select from public.mes_order_delete_requests d where d.order_id=a.sales_order_id) then '삭제 요청된 발주서'
      else null end;
    if reason is not null then failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', reason); continue; end if;
    begin
      delete from public.mes_production_approvals where production_order_id=oid;
      delete from public.orders where id=oid;
      insert into public.mes_work_queue_entries(sales_order_id, sent_by) values(a.sales_order_id, actor)
        on conflict (sales_order_id) do update set sent_by=excluded.sent_by, sent_at=now();
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor, memo)
        values(a.sales_order_id, 'return', a.sales_revision, a.line_plan, actor, '작업지시서 '||o.order_no||' 삭제 후 작업대기로');
      done := done || to_jsonb(o.order_no);
    exception when others then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '연결된 기록이 있어 되돌릴 수 없음('||sqlerrm||')');
    end;
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.list_mes_unissued_orders(), public.send_mes_orders_to_queue(uuid[]) from public, anon;
grant execute on function public.list_mes_unissued_orders(), public.send_mes_orders_to_queue(uuid[]) to authenticated;

-- ===================== 20261206190000_production_daily.sql =====================
-- 생산일보: 기간(한국 날짜 기준) 안의 생산 실적 등록·취소 기록을 발주서·품목·작업자 이름과 함께 돌려준다.
-- 읽기 전용. 로그인한 모든 계정(작업자 포함, can_read) 조회 가능.
-- 작업자는 profiles 표에서 다른 사람 이름을 못 읽으므로 이름은 이 함수(security definer)에서만 붙인다. 단가 없음.

create or replace function public.list_production_daily(p_from date, p_to date) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
  t_from timestamptz;
  t_to timestamptz;
begin
  if auth.uid() is null or not public.can_read() then raise exception '생산일보 조회 권한이 없습니다.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception '조회 기간을 확인하세요.'; end if;
  if p_to - p_from > 62 then raise exception '조회 기간은 최대 2개월입니다.'; end if;
  t_from := (p_from::timestamp) at time zone 'Asia/Seoul';
  t_to := ((p_to + 1)::timestamp) at time zone 'Asia/Seoul';
  select coalesce(jsonb_agg(row_data order by at), '[]'::jsonb) into result
  from (
    select x.at, jsonb_build_object(
      'kind', x.kind, 'id', x.id, 'at', x.at, 'stage', x.stage, 'qty', x.qty, 'reason', x.reason,
      'worker', coalesce(nullif(p.display_name,''), '이름 없음'),
      'order_id', o.id, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'line_no', l.line_no, 'item_name', l.item_name, 'spec', l.spec, 'unit', l.production_unit
    ) as row_data
    from (
      select 'entry'::text as kind, e.id, e.created_at as at, e.stage, e.qty, null::text as reason, e.line_id, e.created_by
        from public.production_entries e where e.created_at >= t_from and e.created_at < t_to
      union all
      select 'correction', c.id, c.created_at, c.stage, c.qty, c.reason, c.line_id, c.created_by
        from public.production_corrections c where c.created_at >= t_from and c.created_at < t_to
    ) x
    join public.order_lines l on l.id = x.line_id
    join public.orders o on o.id = l.order_id
    left join public.profiles p on p.user_id = x.created_by
  ) q;
  return result;
end;
$$;

revoke all on function public.list_production_daily(date, date) from public, anon;
grant execute on function public.list_production_daily(date, date) to authenticated;

-- ===================== 20261206210000_order_edit.sql =====================
-- 발주서 조회(PC 팝업)에서 발주서 수정: 머리 정보 + 품목 수정·추가·삭제 + 품목별 공정.
-- 권한: 관리자·생산관리·영업(can_plan_work). MES 발주서(orders/order_lines/line_stages)만 바꾸고 주문서 원본(mes_sales_orders)·이카운트는 건드리지 않는다.
-- 작업지시(생산 승인)된 발주서는 guard 트리거로 잠겨 있으므로, edit_mes_order 저장 중인 트랜잭션에만 허가 행을 넣어 통과시킨다.
-- 생산 실적·출고·재고 기록과 어긋나는 수정(실적보다 적은 수량, 기록 있는 품목 삭제·공정 제거·단위 변경)은 막는다. 변경 전후는 이력으로 남긴다.

create table if not exists public.mes_order_edit_permits (
    transaction_id xid8 primary key
);
alter table public.mes_order_edit_permits enable row level security;
revoke all on public.mes_order_edit_permits from anon, authenticated;

create table if not exists public.mes_order_edit_history (
    id uuid primary key default gen_random_uuid(),
    order_id uuid not null references public.orders(id) on delete cascade,
    actor uuid not null references auth.users(id),
    edited_at timestamp with time zone not null default now(),
    before jsonb not null,
    after jsonb not null
);
create index if not exists mes_order_edit_history_order_idx on public.mes_order_edit_history(order_id, edited_at desc);
alter table public.mes_order_edit_history enable row level security;
drop policy if exists mes_order_edit_history_read on public.mes_order_edit_history;
create policy mes_order_edit_history_read on public.mes_order_edit_history for select to authenticated using (public.can_plan_work());
revoke all on public.mes_order_edit_history from anon, authenticated;
grant select on public.mes_order_edit_history to authenticated;

create or replace function public.guard_approved_production_order_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  approved boolean;
  affected uuid;
  changing_line uuid;
begin
  -- 발주서 조회 수정(edit_mes_order) 저장 중인 트랜잭션은 통과 (허가 행은 그 함수만 넣고 지움)
  if exists(select from public.mes_order_edit_permits where transaction_id=pg_current_xact_id()) then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name='mes_sales_orders' then
    select exists(select from public.mes_production_approvals where sales_order_id=old.id) into approved;
  elsif tg_table_name='orders' then
    select exists(select from public.mes_production_approvals where production_order_id=old.id) into approved;
    if approved and tg_op='UPDATE' then
      if (to_jsonb(old)-'shipment_status')=(to_jsonb(new)-'shipment_status') then return new; end if;
    end if;
  elsif tg_table_name='order_lines' then
    if tg_op='INSERT' then affected := new.order_id; else affected := old.order_id; end if;
    select exists(select from public.mes_production_approvals where production_order_id=affected) into approved;
    if tg_op='UPDATE' then
      if old.order_id=new.order_id and old.id=new.id then changing_line := old.id; end if;
      if not approved then
        select exists(select from public.mes_production_approvals where production_order_id=new.order_id) into approved;
      end if;
    end if;
  else
    if tg_op='INSERT' then affected := new.line_id; else affected := old.line_id; end if;
    select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
      where l.id=affected) into approved;
    if tg_op='UPDATE' then
      if old.line_id=new.line_id then changing_line := affected; end if;
      if not approved then
        select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
          where l.id=new.line_id) into approved;
      end if;
    else changing_line := affected;
    end if;
  end if;
  if approved and not exists(select from public.mes_production_change_permits
    where transaction_id=pg_current_xact_id() and line_id=changing_line) then
    raise exception 'Production already approved; a change approval is required';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

-- 발주서 한 건의 현재 내용(이력 저장용)
create or replace function public.mes_order_snapshot(p_order_id uuid) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select jsonb_build_object(
    'order', (select to_jsonb(o) - 'created_at' from public.orders o where o.id=p_order_id),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('stages',
        coalesce((select jsonb_agg(s.stage order by s.sort_order) from public.line_stages s where s.line_id=l.id),'[]'::jsonb)) order by l.line_no)
      from public.order_lines l where l.order_id=p_order_id),'[]'::jsonb));
$$;
revoke all on function public.mes_order_snapshot(uuid) from public, anon, authenticated;

-- p_header: {customer, project, due_date('YYYY-MM-DD' 또는 ''), customer_contact, our_contact, order_remark, special_note, freight_terms, site_address}
-- p_lines: [{id(새 품목은 null), delete(true면 삭제), item_name, spec, thickness, treatment, item_weight, item_note, order_qty, order_unit, stages:['cut',...]}]
create or replace function public.edit_mes_order(p_order_id uuid, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders;
  v jsonb;
  l public.order_lines;
  before_doc jsonb;
  new_id uuid;
  qty numeric;
  unit text;
  st text[];
  bad text;
  next_no integer;
  label text;
  all_stages constant text[] := array['cut','bend','weld','plate','paint','form'];
  stage_names constant jsonb := '{"cut":"절단","bend":"절곡","weld":"용접","plate":"도금","paint":"도장","form":"포밍"}';
begin
  if actor is null or not public.can_plan_work() then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  select * into o from public.orders where id=p_order_id for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  if jsonb_typeof(p_header)<>'object' or jsonb_typeof(p_lines)<>'array' then raise exception '수정 내용 형식이 올바르지 않습니다.'; end if;
  if nullif(btrim(p_header->>'customer'),'') is null then raise exception '거래처명을 입력하세요.'; end if;
  if nullif(p_header->>'due_date','') is not null and (p_header->>'due_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식이 올바르지 않습니다.'; end if;

  before_doc := public.mes_order_snapshot(p_order_id);
  insert into public.mes_order_edit_permits values(pg_current_xact_id()) on conflict do nothing;

  update public.orders set
    customer = btrim(p_header->>'customer'),
    project = coalesce(btrim(p_header->>'project'),''),
    due_date = nullif(p_header->>'due_date','')::date,
    customer_contact = nullif(btrim(p_header->>'customer_contact'),''),
    our_contact = nullif(btrim(p_header->>'our_contact'),''),
    order_remark = nullif(btrim(p_header->>'order_remark'),''),
    special_note = nullif(p_header->>'special_note',''),
    freight_terms = nullif(btrim(p_header->>'freight_terms'),''),
    site_address = nullif(btrim(p_header->>'site_address'),'')
  where id=p_order_id;

  select coalesce(max(line_no),0) into next_no from public.order_lines where order_id=p_order_id;

  for v in select value from jsonb_array_elements(p_lines) loop
    -- 공통 값 검사
    st := coalesce(array(select jsonb_array_elements_text(coalesce(v->'stages','[]'::jsonb))),'{}');
    if exists(select from unnest(st) x where not x=any(all_stages)) then raise exception '알 수 없는 공정이 있습니다.'; end if;
    st := array(select x from unnest(all_stages) with ordinality a(x,n) where x=any(st) order by n);

    if nullif(v->>'id','') is null then
      if coalesce((v->>'delete')::boolean,false) then continue; end if;
      label := '새 품목 '||coalesce(nullif(btrim(v->>'item_name'),''),'');
      if nullif(btrim(v->>'item_name'),'') is null then raise exception '새 품목의 품목명을 입력하세요.'; end if;
      qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
      if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
      if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
      next_no := next_no+1;
      insert into public.order_lines(order_id,line_no,item_name,spec,thickness,treatment,order_qty,order_unit,production_unit,factor,item_weight,item_note)
        values(p_order_id,next_no,btrim(v->>'item_name'),coalesce(v->>'spec',''),coalesce(v->>'thickness',''),coalesce(v->>'treatment',''),
               qty,unit,unit,1,nullif(v->>'item_weight',''),nullif(v->>'item_note',''))
        returning id into new_id;
      insert into public.line_stages(line_id,stage,sort_order) select new_id,x,n::integer from unnest(st) with ordinality a(x,n);
      continue;
    end if;

    select * into l from public.order_lines where id=(v->>'id')::uuid and order_id=p_order_id;
    if not found then raise exception '이 발주서에 없는 품목이 있습니다.'; end if;
    label := l.line_no||'번 '||l.item_name;

    if coalesce((v->>'delete')::boolean,false) then
      bad := case
        when exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id) then '생산 실적이 있어 삭제할 수 없습니다'
        when exists(select from public.dispatch_request_items d where d.line_id=l.id) or exists(select from public.dispatch_request_additions d where d.line_id=l.id) then '출고요청 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.stock_movements m where m.line_id=l.id) then '재고 이동 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.mes_production_changes c where c.line_id=l.id) then '공정 변경 요청 이력이 있어 삭제할 수 없습니다'
        else null end;
      if bad is not null then raise exception '%: %', label, bad; end if;
      delete from public.line_stages where line_id=l.id;
      delete from public.order_lines where id=l.id;
      continue;
    end if;

    if nullif(btrim(v->>'item_name'),'') is null then raise exception '%: 품목명을 입력하세요.', label; end if;
    qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
    if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
    if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
    if unit<>l.order_unit and (exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id)) then
      raise exception '%: 생산 실적이 있어 단위를 바꿀 수 없습니다.', label;
    end if;
    -- 실적이 있는 공정은 뺄 수 없음
    select string_agg(stage_names->>s.stage, ', ') into bad from public.line_stages s
      where s.line_id=l.id and not s.stage=any(st)
        and (exists(select from public.production_entries e where e.line_id=l.id and e.stage=s.stage)
          or exists(select from public.production_corrections c where c.line_id=l.id and c.stage=s.stage));
    if bad is not null then raise exception '%: 생산 실적이 있는 공정(%)은 뺄 수 없습니다.', label, bad; end if;

    if unit<>l.order_unit then
      update public.order_lines set order_unit=unit, production_unit=unit, factor=1 where id=l.id;
      l.factor := 1;
    end if;
    -- 이미 생산한 수량보다 적게 줄일 수 없음(생산단위 기준)
    select string_agg((stage_names->>s.stage)||' '||trim(to_char(done,'FM999999990.###')), ', ') into bad from (
      select s.stage, coalesce((select sum(e.qty) from public.production_entries e where e.line_id=l.id and e.stage=s.stage),0)
        - coalesce((select sum(c.qty) from public.production_corrections c where c.line_id=l.id and c.stage=s.stage),0) as done
      from public.line_stages s where s.line_id=l.id and s.stage=any(st)) s
      where done > qty/l.factor + 1e-9;
    if bad is not null then raise exception '%: 이미 생산한 수량(%)보다 적게 줄일 수 없습니다.', label, bad; end if;

    update public.order_lines set
      item_name=btrim(v->>'item_name'), spec=coalesce(v->>'spec',''), thickness=coalesce(v->>'thickness',''), treatment=coalesce(v->>'treatment',''),
      order_qty=qty, item_weight=nullif(v->>'item_weight',''), item_note=nullif(v->>'item_note','')
    where id=l.id;
    delete from public.line_stages where line_id=l.id and not stage=any(st);
    insert into public.line_stages(line_id,stage,sort_order) select l.id,x,n::integer from unnest(st) with ordinality a(x,n)
      on conflict(line_id,stage) do update set sort_order=excluded.sort_order;
  end loop;

  if not exists(select from public.order_lines where order_id=p_order_id) then raise exception '품목이 하나 이상 있어야 합니다.'; end if;
  delete from public.mes_order_edit_permits where transaction_id=pg_current_xact_id();
  insert into public.mes_order_edit_history(order_id,actor,before,after) values(p_order_id,actor,before_doc,public.mes_order_snapshot(p_order_id));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.edit_mes_order(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.edit_mes_order(uuid, jsonb, jsonb) to authenticated;
