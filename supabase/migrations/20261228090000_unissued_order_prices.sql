-- 작업지시 전 발주서 팝업에서도 "₩ 금액 보기"(2026-12-27 사용자: 왜 단가 보기가 없어). 읽기만 한다. 두 번 실행해도 안전하다.
-- 줄 번호별 단가: 등록 뒤 "단가만 넣기"로 채운 값(mes_order_prices)이 있으면 그 값, 없으면 등록 때 읽은 단가.
-- 금액 보기 권한(order.price)이 없으면 null을 돌려주고, 화면은 단추를 안 보여 준다.
create or replace function public.get_mes_unissued_prices(p_order_id uuid) returns jsonb
    language sql stable security definer set search_path to ''
    as $$
  select case when auth.uid() is not null and public.has_mes_perm('order.view') and public.has_mes_perm('order.price') then
    (select coalesce(jsonb_object_agg(x.n::text, coalesce(p.prices->>x.n::text, replace(btrim(x.v->>'price'),',',''), '')), '{}'::jsonb)
       from public.mes_sales_orders s
       cross join lateral jsonb_array_elements(s.lines) with ordinality x(v, n)
       left join public.mes_order_prices p on p.sales_order_id = s.id
      where s.id = p_order_id)
  end;
$$;
revoke all on function public.get_mes_unissued_prices(uuid) from public, anon, authenticated;
grant execute on function public.get_mes_unissued_prices(uuid) to authenticated;
