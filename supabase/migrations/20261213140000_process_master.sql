-- 생산공정 개선 1단계: 공정 마스터(2026-12-13, 사용자 요구서 "MES 생산공정 및 현장 작업관리 구조 개선", 분석은 docs/생산공정개선-분석.md)
-- 공정 종류를 코드·DB 제약에 6개로 고정하지 않고 mes_processes 표에서 관리한다.
--  - 기존 코드(cut 절단, bend 절곡, weld 용접, plate 도금, paint 도장, form 포밍)는 그대로 둔다. 기존 실적·공정 데이터는 바꾸지 않는다.
--  - 새 공정: shear 샤링·laser 레이저·nct NCT(상위 = cut 절단), assemble 조립.
--  - 표시 순서는 지금 화면 순서(절단→절곡→용접→도금→도장→포밍)를 유지하고, 조립은 용접 뒤, 하위공정은 절단 바로 뒤. 관리자가 나중에 바꿀 수 있다.
--  - 실적이 있는 공정은 지울 수 없다(외래키). 쓰지 않으려면 active=false(비활성).
-- 바뀌는 DB 제약·함수(6개 코드를 직접 적었던 곳):
--  line_stages·profiles·production_entries·production_corrections → 공정 마스터 외래키, mes_production_templates → 검사 트리거,
--  approve_mes_sales_production·request_mes_production_change·mes_work_plan_line_state·edit_mes_order → public.mes_process_codes()로 검사.
--  (공정 개수 상한 6 → 20. 그 밖의 동작은 그대로)
-- 이카운트 전송은 공정 코드를 쓰지 않으므로 영향 없음.

create table if not exists public.mes_processes (
    code text primary key,
    name text not null,
    parent_code text references public.mes_processes(code),
    kind text not null default 'internal',
    sort_order integer not null default 0,
    active boolean not null default true,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_processes_code_check check (code ~ '^[a-z][a-z0-9_]{1,29}$'),
    constraint mes_processes_name_check check (length(btrim(name)) between 1 and 30),
    constraint mes_processes_kind_check check (kind in ('internal','outsource')),
    constraint mes_processes_parent_check check (parent_code is distinct from code)
);
comment on table public.mes_processes is '공정 마스터. kind: internal 사내, outsource 외주(도금·도장). parent_code: 상위공정(샤링·레이저·NCT → 절단). 실적이 있으면 삭제 대신 active=false';

insert into public.mes_processes(code,name,parent_code,kind,sort_order) values
  ('cut','절단',null,'internal',10),
  ('shear','샤링','cut','internal',11),
  ('laser','레이저','cut','internal',12),
  ('nct','NCT','cut','internal',13),
  ('bend','절곡',null,'internal',20),
  ('weld','용접',null,'internal',30),
  ('assemble','조립',null,'internal',35),
  ('plate','도금',null,'outsource',40),
  ('paint','도장',null,'outsource',50),
  ('form','포밍',null,'internal',60)
on conflict (code) do nothing;

alter table public.mes_processes enable row level security;
drop policy if exists mes_processes_read on public.mes_processes;
create policy mes_processes_read on public.mes_processes for select to authenticated using (true);
drop policy if exists mes_processes_admin on public.mes_processes;
create policy mes_processes_admin on public.mes_processes to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.mes_processes to authenticated;
grant insert, update, delete on public.mes_processes to authenticated;

-- 공정 코드 목록(표시 순서). 검사용이라 비활성 공정도 포함(기존 데이터 수정 시 막히지 않게). 새로 고르는 목록은 화면에서 active만 보여 준다.
create or replace function public.mes_process_codes() returns text[]
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(array_agg(code order by sort_order, code), '{}') from public.mes_processes $$;
create or replace function public.mes_process_names() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(jsonb_object_agg(code, name), '{}'::jsonb) from public.mes_processes $$;
revoke all on function public.mes_process_codes() from public, anon;
revoke all on function public.mes_process_names() from public, anon;
grant execute on function public.mes_process_codes() to authenticated;
grant execute on function public.mes_process_names() to authenticated;

-- 고정 제약 → 공정 마스터 외래키
alter table public.line_stages drop constraint if exists line_stages_stage_check;
alter table public.line_stages drop constraint if exists line_stages_stage_fkey;
alter table public.line_stages add constraint line_stages_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.profiles drop constraint if exists profiles_stage_check;
alter table public.profiles drop constraint if exists profiles_stage_fkey;
alter table public.profiles add constraint profiles_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.production_entries drop constraint if exists production_entries_stage_fkey;
alter table public.production_entries add constraint production_entries_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.production_corrections drop constraint if exists production_corrections_stage_fkey;
alter table public.production_corrections add constraint production_corrections_stage_fkey foreign key (stage) references public.mes_processes(code);

-- 품목코드별 기본공정 템플릿(배열이라 외래키 대신 트리거로 검사)
alter table public.mes_production_templates drop constraint if exists mes_production_templates_stages_check;
create or replace function public.check_mes_production_template_stages() returns trigger
    language plpgsql
    set search_path to ''
    as $$
begin
  if new.stages is null or cardinality(new.stages) not between 1 and 20 or array_position(new.stages, null) is not null
     or not new.stages <@ public.mes_process_codes()
     or cardinality(new.stages) <> (select count(distinct v) from unnest(new.stages) as s(v)) then
    raise exception '기본공정 템플릿의 공정이 올바르지 않습니다.';
  end if;
  return new;
end $$;
drop trigger if exists mes_production_templates_stages_check on public.mes_production_templates;
create trigger mes_production_templates_stages_check before insert or update on public.mes_production_templates
  for each row execute function public.check_mes_production_template_stages();

-- 6개 코드를 직접 적었던 함수: 공정 마스터로 검사(그 밖의 내용은 기존 그대로)
create or replace function public.approve_mes_sales_production(p_order_id uuid, p_revision integer, p_note text, p_plan jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  actor uuid := auth.uid();
  source public.mes_sales_orders;
  prior public.mes_production_approvals;
  work_id uuid;
  line_id uuid;
  item jsonb;
  plan jsonb;
  stages text[];
  source_unit text;
  work_unit text;
  ratio numeric;
  quantity numeric;
  price numeric;
  i integer;
  note text := btrim(coalesce(p_note,''));
begin
  if not public.is_admin() or actor is null then raise exception 'Production approval requires an administrator'; end if;
  if p_order_id is null or p_revision is null or length(note)>4000 then raise exception 'Invalid approval'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text,0));
  select * into source from public.mes_sales_orders where id=p_order_id for update;
  if not found or source.revision <> p_revision then raise exception 'Order changed; reload first'; end if;
  select * into prior from public.mes_production_approvals where sales_order_id=p_order_id;
  if found then
    if prior.sales_revision=p_revision and prior.work_note=note and prior.line_plan=p_plan then
      return prior.production_order_id;
    end if;
    raise exception 'Production already approved; a change approval is required';
  end if;
  if exists(select from public.mes_order_delete_requests where order_id=p_order_id) then
    raise exception 'Order has a deletion request';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'array' or jsonb_typeof(source.lines) is distinct from 'array' then
    raise exception 'Invalid production plan';
  end if;
  if jsonb_array_length(source.lines) not between 1 and 1000
     or jsonb_array_length(source.lines) <> jsonb_array_length(p_plan) then
    raise exception 'Every saved line needs a production plan';
  end if;
  if exists(select from public.orders where order_no=source.order_no) then
    raise exception 'Existing production order number; manual reconciliation required';
  end if;

  insert into public.orders(order_no,customer,project,due_date,customer_contact,our_contact,
      order_remark,special_note,freight_terms,site_address)
  values(source.order_no, source.header->>'customer', coalesce(source.header->>'project',''),
     nullif(source.header->>'due','')::date, source.header->>'customerContact', source.header->>'ourContact',
     source.header->>'remark', note, source.header->>'freight', source.header->>'address')
  returning id into work_id;

  for i in 0..jsonb_array_length(source.lines)-1 loop
    item := source.lines->i;
    plan := p_plan->i;
    if jsonb_typeof(plan->'stages') is distinct from 'array' then
      raise exception 'Select processes for line %', i+1;
    end if;
    select array_agg(value order by n) into stages
      from jsonb_array_elements_text(plan->'stages') with ordinality as x(value,n);
    source_unit := upper(btrim(coalesce(item->>'unit','')));
    work_unit := upper(btrim(coalesce(plan->>'productionUnit','')));
    ratio := (plan->>'factor')::numeric;
    quantity := (item->>'qty')::numeric;
    price := (item->>'price')::numeric;
    if source_unit not in ('M','EA','SET') or work_unit not in ('M','EA','SET')
       or ratio is null or ratio <= 0 or ratio >= 1000000000 or (source_unit=work_unit and ratio<>1)
       or quantity is null or quantity<=0 or quantity>=1000000000
       or price is null or price<0 or price>=1000000000000
       or btrim(coalesce(item->>'name',''))=''
       or stages is null or cardinality(stages) not between 1 and 20
       or array_position(stages, null) is not null
       or not stages <@ public.mes_process_codes()
       or cardinality(stages) <> (select count(distinct value) from unnest(stages) as s(value)) then
      raise exception 'Check processes, quantity and units for line %', i+1;
    end if;
    insert into public.order_lines(order_id,line_no,item_name,spec,thickness,order_qty,order_unit,
        production_unit,factor,item_weight,item_note)
    values(work_id,i+1,item->>'name',coalesce(item->>'spec',''),coalesce(item->>'thickness',''),
      quantity,source_unit,work_unit,ratio,item->>'weight',item->>'note')
    returning id into line_id;
    insert into public.line_stages(line_id,stage,sort_order)
      select line_id,value,n::integer from unnest(stages) with ordinality as x(value,n);
    insert into public.line_prices(line_id,unit_price,amount)
      values(line_id,price,round(quantity*price));
  end loop;
  insert into public.mes_production_approvals(sales_order_id,production_order_id,sales_revision,approved_by,work_note,line_plan)
    values(p_order_id,work_id,p_revision,actor,note,p_plan);
  return work_id;
end;
$$;

create or replace function public.request_mes_production_change(p_line_id uuid, p_quantity numeric, p_spec text, p_stages text[], p_reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare line public.order_lines; current_plan jsonb; proposed jsonb; request_id uuid;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrator required'; end if;
  select l.* into line from public.order_lines l join public.mes_production_approvals a
    on a.production_order_id=l.order_id where l.id=p_line_id for update of l;
  if not found then raise exception 'Approved production line required'; end if;
  if p_quantity is null or p_quantity<=0 or p_quantity>=1000000000 or p_spec is null or length(p_spec)>500
    or p_stages is null or cardinality(p_stages) not between 1 and 20 or array_position(p_stages,null) is not null
    or not p_stages <@ public.mes_process_codes()
    or cardinality(p_stages)<>(select count(distinct value) from unnest(p_stages) as x(value))
    or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Invalid production change'; end if;
  current_plan := public.mes_production_line_snapshot(p_line_id);
  proposed := jsonb_build_object('quantity',p_quantity,'spec',btrim(p_spec),'stages',to_jsonb(p_stages));
  if proposed=current_plan then raise exception 'No changes to approve'; end if;
  insert into public.mes_production_changes(line_id,before_plan,after_plan,reason,requested_by)
    values(p_line_id,current_plan,proposed,btrim(p_reason),auth.uid()) returning id into request_id;
  return request_id;
end;
$$;

create or replace function public.mes_work_plan_line_state(p jsonb, p_line integer) returns text
    language plpgsql stable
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
  if cardinality(st) > 20 or not st <@ public.mes_process_codes()
     or cardinality(st) <> (select count(distinct v) from unnest(st) as s(v)) then
    raise exception '%번 품목: 공정 선택 오류', p_line;
  end if;
  if length(coalesce(p->>'note','')) > 1000 then raise exception '%번 품목: 작업 특이사항은 1000자 이내', p_line; end if;
  if p ? 'stageNotes' then
    if jsonb_typeof(p->'stageNotes') <> 'object' then raise exception '%번 품목: 공정 코멘트 형식 오류', p_line; end if;
    for k in select jsonb_object_keys(p->'stageNotes') loop
      if not k = any(public.mes_process_codes()) or length(coalesce(p->'stageNotes'->>k,'')) > 500 then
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
  all_stages constant text[] := public.mes_process_codes();  -- 공정 마스터 표시 순서
  stage_names constant jsonb := public.mes_process_names();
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
