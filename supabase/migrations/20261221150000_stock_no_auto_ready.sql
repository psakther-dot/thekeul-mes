-- 재고로 전량 채운 품목을 작업지시 때 자동으로 "완료 체크"(mes_line_ready)하지 않는다(2026-12-21 사용자 요청)
--   "재고가 있다고 진행도가 출고가능이 되면 안 돼. 출하 쪽에서 포장도 해야 하니까 출하가 완료 체크를 했을 때만 출고가능"
--   화면은 전량 재고인 품목을 완료 체크 전까지 "재고있음"으로 보여 준다.
-- 바뀌는 것: mes_stock_allocate_on_instruct() 에서 mes_line_ready 자동 기록 3줄만 뺌(나머지는 20261218120000_stock_item_code.sql 그대로).
-- 이미 자동으로 완료 체크된 기록은 건드리지 않는다(필요하면 작업지시서에서 "취소"로 되돌림).

create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric; v_lines jsonb;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  select s.lines into v_lines from public.mes_sales_orders s where s.id = new.sales_order_id;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    v_item := public.mes_stock_match(v_lines->i->>'code', l.item_name, l.spec, l.order_unit);
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
  end loop;
  return new;
end;
$$;
