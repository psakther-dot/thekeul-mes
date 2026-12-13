-- 생산공정 개선 2단계: 절단 하위공정(샤링·레이저·NCT) 지정, 품목별 공정 순서 유지(2026-12-13, docs/생산공정개선-분석.md)
-- 1) mes_work_plan_line_state: 하위공정이 있는 상위공정(절단)만 지정한 품목은 '미지정'(unset)으로 본다.
--    → 작업대기 저장은 되지만 작업지시는 하위공정을 골라야 할 수 있다. 기존 작업대기 저장분에 '절단'만 있으면 다시 골라야 한다(데이터는 그대로).
--    이미 작업지시된 기존 '절단' 공정·실적은 그대로 둔다(변환하지 않음).
-- 2) edit_mes_order(발주서 수정): 공정을 표시 순서로 다시 정렬하던 것을 없애고, 보낸 순서를 그대로 저장한다(중복은 거부).
-- 그 밖의 동작은 20261213140000_process_master.sql 정의와 같다.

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
  -- 하위공정이 있는 상위공정(절단)만 지정 = 하위공정 미지정 → 작업지시 전 '미지정'으로 본다(저장은 됨)
  if exists(select 1 from unnest(st) as s(v) join public.mes_processes c on c.parent_code = s.v and c.active) then return 'unset'; end if;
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
    -- 품목별 공정 순서는 보낸 순서 그대로(2단계: 순서 변경 가능). 같은 공정 중복은 거부
    if cardinality(st) <> (select count(distinct x) from unnest(st) x) then raise exception '같은 공정이 두 번 들어 있습니다.'; end if;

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
