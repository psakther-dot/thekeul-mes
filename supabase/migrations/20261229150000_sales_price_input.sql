-- 발주서 수정창에서 단가 넣기(2026-12-29 사용자 선택 시안 A, docs/mockup/sales-price-edit.html). 판매 넘기기 [단가 입력하기]도 같은 창을 연다.
-- 발주서 단가(line_prices)에 바로 저장 → 발주서 금액 보기·거래명세서·판매가 같은 값을 쓴다.
-- 작업지시를 취소했다 다시 내려도 남도록 mes_order_prices에도 같이 둔다("단가만 넣기"와 같음). 이카운트로는 보내지 않는다.
-- p_prices = {"품목 줄 id": 단가}. 보낸 줄만 바꾸고, 0은 비우기. 돌려주는 값은 바뀐 줄 수
create or replace function public.save_mes_order_line_prices(p_order uuid, p_prices jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := auth.uid(); v_sales uuid; v_new jsonb := '{}'::jsonb; v_count integer; k text; v text; v_price numeric; l record; n integer := 0;
begin
  if actor is null or not public.has_mes_perm('order.price') or not (public.has_mes_perm('order.edit') or public.has_mes_perm('order.create') or public.has_mes_perm('dispatch.sales')) then
    raise exception '단가를 넣을 권한이 없습니다(발주서 금액 보기와, 발주서 수정 또는 판매 넘기기가 켜져 있어야 합니다).'; end if;
  if jsonb_typeof(p_prices) is distinct from 'object' or p_prices = '{}'::jsonb then raise exception '넣을 단가가 없습니다.'; end if;
  perform 1 from public.orders where id = p_order for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  select a.sales_order_id into v_sales from public.mes_production_approvals a where a.production_order_id = p_order limit 1;
  if v_sales is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||v_sales::text, 0));
    select jsonb_array_length(s.lines) into v_count from public.mes_sales_orders s where s.id = v_sales;
  end if;
  for k, v in select * from jsonb_each_text(p_prices) loop
    select x.id, x.line_no, x.item_name, x.order_qty, coalesce(p.unit_price, 0) as old into l
      from public.order_lines x left join public.line_prices p on p.line_id = x.id where x.order_id = p_order and x.id::text = k;
    if not found then raise exception '그사이 발주서 품목이 바뀌었습니다. 새로고침한 뒤 다시 하세요.'; end if;
    if v is null or v !~ '^\d{1,12}(\.\d{1,4})?$' then raise exception '%: 단가는 0 이상의 숫자로 넣으세요.', l.item_name; end if;
    v_price := v::numeric;
    if v_price = l.old then continue; end if;
    insert into public.line_prices(line_id, unit_price, amount) values (l.id, v_price, round(l.order_qty * v_price))
    on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
    n := n + 1;
    -- 작업지시 뒤에 새로 넣은 품목은 원본 주문서에 없는 줄이라 뺀다
    if l.line_no <= v_count then v_new := v_new || jsonb_build_object(l.line_no::text, v_price); end if;
  end loop;
  if v_new <> '{}'::jsonb then
    insert into public.mes_order_prices(sales_order_id, prices, updated_by) values (v_sales, v_new, actor)
    on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices, updated_by = actor, updated_at = now();
  end if;
  return n;
end;
$$;
revoke all on function public.save_mes_order_line_prices(uuid, jsonb) from public, anon;
grant execute on function public.save_mes_order_line_prices(uuid, jsonb) to authenticated;

-- 수정창 저장 = 발주서 수정 + 단가를 한 번에(하나라도 틀리면 둘 다 저장 안 됨). 단가는 바꾼 줄에만 "unit_price"를 붙여 보낸다
create or replace function public.edit_mes_order_priced(p_order_id uuid, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare r jsonb; v_max integer; v_prices jsonb;
begin
  perform 1 from public.orders where id = p_order_id for update;
  select coalesce(max(line_no), 0) into v_max from public.order_lines where order_id = p_order_id;
  r := public.edit_mes_order(p_order_id, p_header, p_lines);
  -- 새 품목은 보낸 차례대로 줄 번호가 이어진다(edit_mes_order와 같은 규칙)
  select coalesce(jsonb_object_agg(coalesce(x.v->>'id', l.id::text), x.v->>'unit_price'), '{}'::jsonb) into v_prices
    from (select e.v, count(*) filter (where nullif(e.v->>'id','') is null) over (order by e.n) as new_no
            from jsonb_array_elements(p_lines) with ordinality e(v, n) where not coalesce((e.v->>'delete')::boolean, false)) x
    left join public.order_lines l on nullif(x.v->>'id','') is null and l.order_id = p_order_id and l.line_no = v_max + x.new_no
   where x.v ? 'unit_price';
  if v_prices <> '{}'::jsonb then perform public.save_mes_order_line_prices(p_order_id, v_prices); end if;
  return r;
end;
$$;

-- 작업지시 전 발주서도 같은 방식. 단가는 mes_order_prices에(원본은 그대로), 작업지시를 내리면 옮겨진다
create or replace function public.edit_mes_unissued_order_priced(p_order_id uuid, p_revision integer, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare r jsonb; x record; v_new jsonb := '{}'::jsonb;
begin
  r := public.edit_mes_unissued_order(p_order_id, p_revision, p_header, p_lines);
  for x in select e.v, row_number() over (order by e.n) as no from jsonb_array_elements(p_lines) with ordinality e(v, n)
            where not coalesce((e.v->>'delete')::boolean, false) loop
    if not x.v ? 'unit_price' then continue; end if;
    if x.v->>'unit_price' is null or x.v->>'unit_price' !~ '^\d{1,12}(\.\d{1,4})?$' then raise exception '%: 단가는 0 이상의 숫자로 넣으세요.', x.v->>'item_name'; end if;
    v_new := v_new || jsonb_build_object(x.no::text, (x.v->>'unit_price')::numeric);
  end loop;
  if v_new = '{}'::jsonb then return r; end if;
  if not public.has_mes_perm('order.price') then raise exception '단가를 넣을 권한이 없습니다(발주서 금액 보기가 켜져 있어야 합니다).'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||p_order_id::text, 0));
  insert into public.mes_order_prices(sales_order_id, prices, updated_by) values (p_order_id, v_new, auth.uid())
  on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices, updated_by = excluded.updated_by, updated_at = now();
  return r;
end;
$$;
revoke all on function public.edit_mes_order_priced(uuid, jsonb, jsonb), public.edit_mes_unissued_order_priced(uuid, integer, jsonb, jsonb) from public, anon;
grant execute on function public.edit_mes_order_priced(uuid, jsonb, jsonb), public.edit_mes_unissued_order_priced(uuid, integer, jsonb, jsonb) to authenticated;

-- 수량을 고치면 공급가액도 따라간다(예전에는 옛 수량으로 계산한 금액이 그대로 남았다)
create or replace function public.sync_mes_line_amount() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  update public.line_prices set amount = round(new.order_qty * unit_price) where line_id = new.id and unit_price > 0;
  return null;
end;
$$;
revoke all on function public.sync_mes_line_amount() from public, anon, authenticated;
drop trigger if exists mes_line_amount_sync on public.order_lines;
create trigger mes_line_amount_sync after update of order_qty on public.order_lines
  for each row when (old.order_qty is distinct from new.order_qty) execute function public.sync_mes_line_amount();
notify pgrst, 'reload schema';
