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
