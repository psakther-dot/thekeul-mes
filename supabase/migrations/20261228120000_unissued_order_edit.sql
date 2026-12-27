-- 작업지시 전 발주서 수정(2026-12-27 사용자: 왜 발주서에 수정 버튼이 없어)
-- 발주서 조회 팝업의 "수정"을 작업지시 전 발주서에서도 쓴다. MES 발주서(mes_sales_orders)만 바뀌고 이카운트로는 아무것도 보내지 않는다.
--  * 권한: order.edit(발주서 수정·취소). 단가는 화면으로 주고받지 않고 여기서 그대로 지킨다(금액 보기 권한이 없는 사람도 고치므로).
--  * 이카운트에서 가져온 발주서는 재전송을 막으려고 '전송 완료'로 잠겨 있다 → 이 함수의 수정만 통과시킨다(전송 기록은 그대로라 재전송은 계속 막힘).
--    MES에서 이카운트로 보낸 발주서(가져온 것이 아닌 것)는 전처럼 못 고친다.
--  * 고치기 전·후를 mes_unissued_order_edits에 남긴다. 두 번 실행해도 안전하다.

create table if not exists public.mes_unissued_order_edits (
  id bigint generated always as identity primary key,
  sales_order_id uuid not null references public.mes_sales_orders(id) on delete cascade,
  actor uuid not null, edited_at timestamptz not null default now(),
  before jsonb not null, after jsonb not null   -- {header, lines, prices}
);
create index if not exists mes_unissued_order_edits_order_idx on public.mes_unissued_order_edits(sales_order_id, edited_at desc);
alter table public.mes_unissued_order_edits enable row level security;
revoke all on public.mes_unissued_order_edits from public, anon, authenticated;

-- 전송 잠금: 발주서 수정 함수가 연 거래(mes_order_edit_permits)의 UPDATE만 통과. 나머지는 원래 정의 그대로
create or replace function public.guard_mes_order_update() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(old.id::text, 0));
  if tg_op = 'UPDATE' and exists(select from public.mes_order_edit_permits where transaction_id = pg_catalog.pg_current_xact_id()) then
    return new;
  end if;
  if exists(select 1 from public.mes_ecount_transmissions where order_id = old.id and status in ('sending', 'success', 'unknown')) then
    raise exception 'Order is locked by Ecount transmission';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- 고칠 수 없는 까닭. 고칠 수 있으면 null
create or replace function public.mes_unissued_edit_block(p_order_id uuid) returns text
    language sql stable security definer set search_path to ''
    as $$
  select case
    when exists(select from public.mes_production_approvals where sales_order_id = p_order_id) then '이미 작업지시된 발주서입니다. 창을 닫고 다시 열어 주세요.'
    when exists(select from public.mes_work_queue_removals where sales_order_id = p_order_id) then '취소한 발주서입니다. 취소를 해제한 뒤 수정하세요.'
    when exists(select from public.mes_order_delete_requests where order_id = p_order_id) then '삭제 요청된 발주서입니다.'
    when not exists(select from public.mes_ecount_imports where sales_order_id = p_order_id)
     and exists(select from public.mes_ecount_transmissions where order_id = p_order_id and status in ('sending','success','unknown')) then 'MES에서 이카운트로 보낸 발주서라 여기서 고칠 수 없습니다.'
  end;
$$;

-- 수정창에 채울 내용(단가 제외)
create or replace function public.get_mes_unissued_for_edit(p_order_id uuid) returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare s public.mes_sales_orders; why text;
begin
  if auth.uid() is null or not public.has_mes_perm('order.edit') then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  select * into s from public.mes_sales_orders where id = p_order_id;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  why := public.mes_unissued_edit_block(p_order_id);
  if why is not null then raise exception '%', why; end if;
  return jsonb_build_object('revision', s.revision,
    'header', jsonb_build_object('customer', s.header->>'customer', 'project', s.header->>'project', 'due_date', s.header->>'due',
      'customer_contact', s.header->>'customerContact', 'our_contact', s.header->>'ourContact', 'order_remark', s.header->>'remark',
      'special_note', s.header->>'special', 'freight_terms', s.header->>'freight', 'site_address', s.header->>'address'),
    'lines', (select coalesce(jsonb_agg((v - 'price') || jsonb_build_object('no', n) order by n), '[]'::jsonb) from jsonb_array_elements(s.lines) with ordinality x(v, n)));
end;
$$;

-- p_lines: [{no(원래 줄 번호, 새 품목은 null), delete, code, item_name, spec, thickness, item_weight, item_note, order_qty, order_unit}]
-- 원래 줄은 빠짐없이 보내야 한다(지울 줄은 delete=true). 반환: {ok, notes:[안내 문구]}
create or replace function public.edit_mes_unissued_order(p_order_id uuid, p_revision integer, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); s public.mes_sales_orders; why text; h jsonb; v jsonb; old jsonb; label text; v_no integer; v_n integer := 0;
  v_qty numeric; v_unit text; v_lines jsonb := '[]'::jsonb; seen integer[] := '{}'; v_old_prices jsonb; v_prices jsonb := '{}'::jsonb;
  v_name text; v_due text; v_code text; notes text[] := '{}';
begin
  if actor is null or not public.has_mes_perm('order.edit') then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or p_revision is null then raise exception '수정 내용 형식이 올바르지 않습니다.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
  select * into s from public.mes_sales_orders where id = p_order_id for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  why := public.mes_unissued_edit_block(p_order_id);
  if why is not null then raise exception '%', why; end if;
  if s.revision <> p_revision then raise exception '그 사이에 다른 사람이 이 발주서를 고쳤습니다. 창을 닫고 다시 열어 주세요.'; end if;

  v_name := btrim(coalesce(p_header->>'customer','')); v_due := btrim(coalesce(p_header->>'due_date',''));
  if v_name = '' then raise exception '거래처명을 입력하세요.'; end if;
  if v_due <> '' and v_due !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식이 올바르지 않습니다.'; end if;
  if v_due <> '' then perform v_due::date; end if;
  h := s.header || jsonb_build_object('customer', v_name, 'project', btrim(coalesce(p_header->>'project','')), 'due', v_due,
    'customerContact', btrim(coalesce(p_header->>'customer_contact','')), 'ourContact', btrim(coalesce(p_header->>'our_contact','')),
    'remark', btrim(coalesce(p_header->>'order_remark','')), 'special', coalesce(p_header->>'special_note',''),
    'freight', btrim(coalesce(p_header->>'freight_terms','')), 'address', btrim(coalesce(p_header->>'site_address','')));
  -- 거래처·프로젝트 이름이 바뀌면 옛 코드로 판매가 잡히지 않게 코드도 새 이름으로 다시 찾는다(하나로 정해질 때만)
  if v_name <> btrim(coalesce(s.header->>'customer','')) then
    select case when count(*) = 1 then min(cust_cd) end into v_code from public.ecount_customers where is_active and btrim(cust_name) = v_name;
    h := h || jsonb_build_object('customerCode', coalesce(v_code,''));
    if v_code is null then notes := notes || '거래처 목록에 같은 이름이 없어 거래처코드를 비웠습니다.'::text; end if;
  end if;
  if h->>'project' <> btrim(coalesce(s.header->>'project','')) then
    v_code := null;
    if h->>'project' <> '' then
      select case when count(*) = 1 then min(code) end into v_code from public.ecount_order_master where kind = 'project' and is_active and btrim(name) = h->>'project';
      if v_code is null then notes := notes || '프로젝트 목록에 같은 이름이 없어 프로젝트코드를 비웠습니다.'::text; end if;
    end if;
    h := (h - 'projectRequestId') || jsonb_build_object('projectCode', coalesce(v_code,''));
  end if;

  select prices into v_old_prices from public.mes_order_prices where sales_order_id = p_order_id for update;
  for v in select value from jsonb_array_elements(p_lines) loop
    v_no := nullif(v->>'no','')::integer; old := null;
    if v_no is not null then
      if v_no < 1 or v_no > jsonb_array_length(s.lines) or v_no = any(seen) then raise exception '품목 줄 번호가 맞지 않습니다. 창을 닫고 다시 열어 주세요.'; end if;
      seen := seen || v_no; old := s.lines->(v_no-1);
    end if;
    if coalesce((v->>'delete')::boolean, false) then continue; end if;
    label := case when v_no is null then '새 품목' else v_no||'번' end || ' ' || coalesce(btrim(v->>'item_name'),'');
    if btrim(coalesce(v->>'item_name','')) = '' then raise exception '%: 품목명을 입력하세요.', label; end if;
    begin v_qty := nullif(btrim(coalesce(v->>'order_qty','')),'')::numeric; exception when others then v_qty := null; end;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
    v_unit := v->>'order_unit';
    if v_unit is null or v_unit not in ('M','EA','SET') then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
    v_n := v_n + 1;
    v_lines := v_lines || jsonb_build_array(coalesce(old, jsonb_build_object('price','0')) || jsonb_build_object(
      'code', btrim(coalesce(v->>'code','')), 'name', btrim(v->>'item_name'), 'spec', btrim(coalesce(v->>'spec','')), 'thickness', btrim(coalesce(v->>'thickness','')),
      'weight', btrim(coalesce(v->>'item_weight','')), 'note', btrim(coalesce(v->>'item_note','')), 'unit', v_unit, 'qty', trim_scale(v_qty)::text,
      -- 품목 납기: 발주서 납기와 같던 줄은 새 납기를 따라가고, 따로 정한 줄은 그대로
      'due', case when old is null then v_due when coalesce(old->>'due','') in ('', coalesce(s.header->>'due','')) and coalesce(old->>'due','') <> '' then v_due else coalesce(old->>'due','') end));
    if v_no is not null and v_old_prices ? v_no::text then v_prices := v_prices || jsonb_build_object(v_n::text, v_old_prices->v_no::text); end if;
  end loop;
  if cardinality(seen) <> jsonb_array_length(s.lines) then raise exception '빠진 품목 줄이 있습니다. 창을 닫고 다시 열어 주세요.'; end if;
  if v_n not between 1 and 1000 then raise exception '품목이 하나 이상 있어야 합니다.'; end if;
  if h = s.header and v_lines = s.lines then return jsonb_build_object('ok', true, 'notes', '[]'::jsonb); end if;

  insert into public.mes_order_edit_permits(transaction_id) values(pg_catalog.pg_current_xact_id()) on conflict do nothing;
  update public.mes_sales_orders set header = h, lines = v_lines, revision = revision + 1, updated_at = now() where id = p_order_id;
  delete from public.mes_order_edit_permits where transaction_id = pg_catalog.pg_current_xact_id();
  if v_old_prices is not null then update public.mes_order_prices set prices = v_prices, updated_by = actor, updated_at = now() where sales_order_id = p_order_id; end if;
  insert into public.mes_unissued_order_edits(sales_order_id, actor, before, after)
    values(p_order_id, actor, jsonb_build_object('header', s.header, 'lines', s.lines, 'prices', v_old_prices), jsonb_build_object('header', h, 'lines', v_lines, 'prices', case when v_old_prices is null then null else v_prices end));
  return jsonb_build_object('ok', true, 'notes', to_jsonb(notes));
end;
$$;

revoke all on function public.guard_mes_order_update(), public.mes_unissued_edit_block(uuid), public.get_mes_unissued_for_edit(uuid), public.edit_mes_unissued_order(uuid, integer, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.get_mes_unissued_for_edit(uuid), public.edit_mes_unissued_order(uuid, integer, jsonb, jsonb) to authenticated;
