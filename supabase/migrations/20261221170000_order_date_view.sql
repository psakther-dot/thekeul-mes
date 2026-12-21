-- 발주서 조회 팝업 위쪽 "일정" 카드의 발주일자(2026-12-21 사용자 선택 시안 G, docs/mockup/lookup-header.html)
-- 작업지시된 발주서(orders)에는 발주일자 칸이 없어서, 원본 주문서(mes_sales_orders.header->>'date')에서 읽어 온다.
-- 생산관리 계정은 주문서·승인 표를 직접 못 읽으므로 읽기 전용 함수로 날짜 하나만 돌려준다. 쓰기 없음.
-- p_order_id: orders.id(작업지시된 발주서) 또는 mes_sales_orders.id(작업지시 전) 둘 다 받는다.

create or replace function public.get_mes_order_date(p_order_id uuid) returns text
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_date text;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '발주서 조회 권한이 없습니다.'; end if;
  select nullif(btrim(s.header->>'date'),'') into v_date
    from public.mes_sales_orders s
   where s.id = coalesce((select a.sales_order_id from public.mes_production_approvals a where a.production_order_id = p_order_id limit 1), p_order_id);
  return v_date;
end;
$$;

revoke all on function public.get_mes_order_date(uuid) from public, anon;
grant execute on function public.get_mes_order_date(uuid) to authenticated;
