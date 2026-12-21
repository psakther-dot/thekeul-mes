-- 발주서 조회 팝업 "재고" 칸(2026-12-21 사용자 선택 시안 B, docs/mockup/lookup-stock.html)
-- 발주서 한 건의 품목마다 맞는 재고 품목(품목코드+단위, 코드 없거나 00073이면 품목명·규격·단위)과
-- 현재고·예약(잡아 둔 양, 이 발주서 포함)·이 줄이 잡아 둔 양·안전재고를 돌려준다. 읽기만 한다.
-- p_order_id: 작업지시된 발주서(orders.id) 또는 작업지시 전 발주서(mes_sales_orders.id)
-- 재고 사용을 끈 품목(active=false)은 안 보여 준다. 단 이 줄이 이미 재고를 잡아 두었으면 보여 준다.

create or replace function public.get_mes_order_stock(p_order_id uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_so uuid;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if exists(select from public.orders where id = p_order_id) then
    select sales_order_id into v_so from public.mes_production_approvals where production_order_id = p_order_id;
    select jsonb_agg(x order by (x->>'line_no')::int) into v_rows from (
      select jsonb_build_object('line_no', l.line_no, 'item_id', i.id, 'unit', i.unit,
        'on_hand', coalesce((select sum(m.qty) from public.mes_stock_moves m where m.item_id = i.id), 0),
        'reserved', coalesce((select sum(a.qty - a.used_qty) from public.mes_stock_allocations a where a.item_id = i.id and a.released_at is null), 0),
        'this_qty', coalesce((select a.qty from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null), 0),
        'safety_qty', i.safety_qty) x
        from public.order_lines l
        left join public.mes_sales_orders so on so.id = v_so
        join public.mes_stock_items i on i.id = coalesce(
          (select a.item_id from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null),
          public.mes_stock_match(so.lines->(l.line_no-1)->>'code', l.item_name, l.spec, l.order_unit))
       where l.order_id = p_order_id
         and (i.active or exists(select from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null))
    ) t;
  else
    select jsonb_agg(x order by (x->>'line_no')::int) into v_rows from (
      select jsonb_build_object('line_no', n, 'item_id', i.id, 'unit', i.unit,
        'on_hand', coalesce((select sum(m.qty) from public.mes_stock_moves m where m.item_id = i.id), 0),
        'reserved', coalesce((select sum(a.qty - a.used_qty) from public.mes_stock_allocations a where a.item_id = i.id and a.released_at is null), 0),
        'this_qty', 0,
        'safety_qty', i.safety_qty) x
        from public.mes_sales_orders so
        cross join lateral jsonb_array_elements(so.lines) with ordinality as e(v, n)
        join public.mes_stock_items i on i.id = public.mes_stock_match(v->>'code', v->>'name', v->>'spec', v->>'unit')
       where so.id = p_order_id and i.active
    ) t;
  end if;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.get_mes_order_stock(uuid) from public, anon;
grant execute on function public.get_mes_order_stock(uuid) to authenticated;
notify pgrst, 'reload schema';
