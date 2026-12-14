-- 공정 없음 품목의 구분(구매품·재고·외주·사급)을 작업지시서·발주서 조회 화면에서 보여주기 위한 조회 함수(2026-12-14).
-- 구분은 작업대기 계획 JSON(noneReason)에만 저장되어 있고, 작업지시 때 mes_production_approvals.line_plan에 그대로 남는다
-- (line_plan 순서 = order_lines.line_no - 1, instruct_mes_work_order 참고).
-- mes_production_approvals는 관리자·영업만 읽을 수 있어서, 구분 값만 꺼내 주는 함수를 둔다(작업자 포함 로그인 계정 전부).
-- 표 구조 변경·데이터 쓰기 없음. 공정이 하나라도 있는 품목(나중에 공정이 생긴 품목)은 돌려주지 않는다.

create or replace function public.list_mes_none_reasons() returns table(line_id uuid, reason text)
    language sql stable security definer
    set search_path to ''
    as $$
  with latest as (
    select distinct on (a.production_order_id) a.production_order_id, a.line_plan
      from public.mes_production_approvals a
     where jsonb_typeof(a.line_plan) = 'array'
     order by a.production_order_id, a.approved_at desc
  )
  select l.id, p.value->>'noneReason'
    from latest
    join lateral jsonb_array_elements(latest.line_plan) with ordinality as p(value, n) on true
    join public.order_lines l on l.order_id = latest.production_order_id and l.line_no = p.n
   where auth.uid() is not null
     and jsonb_typeof(p.value) = 'object'
     and (p.value->>'none')::boolean is true
     and p.value->>'noneReason' in ('구매품','재고','외주','사급')
     and not exists(select from public.line_stages s where s.line_id = l.id);
$$;

revoke all on function public.list_mes_none_reasons() from public, anon;
grant execute on function public.list_mes_none_reasons() to authenticated;
