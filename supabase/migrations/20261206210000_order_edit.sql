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
