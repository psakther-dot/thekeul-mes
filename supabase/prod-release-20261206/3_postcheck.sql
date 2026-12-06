-- 운영 반영 후 확인 (읽기 전용). 모든 줄이 OK여야 정상.
with
fns(n, sig) as (values
  ('can_write_stage','can_write_stage(text)'),('can_plan_work','can_plan_work()'),
  ('mes_work_plan_line_state','mes_work_plan_line_state(jsonb,integer)'),('list_mes_work_queue','list_mes_work_queue()'),
  ('get_mes_work_order','get_mes_work_order(uuid)'),('save_mes_work_plan','save_mes_work_plan(uuid,integer,jsonb)'),
  ('instruct_mes_work_order','instruct_mes_work_order(uuid,integer,jsonb)'),('remove_mes_work_queue','remove_mes_work_queue(uuid[])'),
  ('restore_mes_work_queue','restore_mes_work_queue(uuid[])'),('return_mes_orders_to_queue','return_mes_orders_to_queue(uuid[])'),
  ('list_mes_unissued_orders','list_mes_unissued_orders()'),('send_mes_orders_to_queue','send_mes_orders_to_queue(uuid[])'),
  ('list_production_daily','list_production_daily(date,date)'),('edit_mes_order','edit_mes_order(uuid,jsonb,jsonb)')),
tbls(n) as (values
  ('mes_work_plans'),('mes_work_plan_history'),('line_work_notes'),('mes_work_queue_removals'),
  ('mes_work_queue_entries'),('mes_order_edit_permits'),('mes_order_edit_history'))
select * from (
  select 1 as no, '새 함수 14개' as 항목,
    coalesce('없음: '||(select string_agg(n, ', ') from fns where to_regprocedure('public.'||sig) is null), '모두 있음') as 결과,
    case when exists(select from fns where to_regprocedure('public.'||sig) is null) then 'FAIL' else 'OK' end as 판정
  union all
  select 2, '로그인 사용자 실행 권한',
    coalesce('없음: '||(select string_agg(n, ', ') from fns where to_regprocedure('public.'||sig) is not null
      and not has_function_privilege('authenticated', to_regprocedure('public.'||sig), 'EXECUTE')), '모두 있음'),
    case when exists(select from fns where to_regprocedure('public.'||sig) is not null
      and not has_function_privilege('authenticated', to_regprocedure('public.'||sig), 'EXECUTE')) then 'FAIL' else 'OK' end
  union all
  select 3, '비로그인(anon) 실행 차단(can_write_stage는 기존부터 열려 있고 비로그인은 항상 false라 제외)',
    coalesce('열림: '||(select string_agg(n, ', ') from fns where to_regprocedure('public.'||sig) is not null and n<>'can_write_stage'
      and has_function_privilege('anon', to_regprocedure('public.'||sig), 'EXECUTE')), '모두 막힘'),
    case when exists(select from fns where to_regprocedure('public.'||sig) is not null and n<>'can_write_stage'
      and has_function_privilege('anon', to_regprocedure('public.'||sig), 'EXECUTE')) then 'FAIL' else 'OK' end
  union all
  select 4, '새 표 7개 + 행 보안(RLS)',
    coalesce('문제: '||(select string_agg(n, ', ') from tbls t where to_regclass('public.'||n) is null
      or not (select relrowsecurity from pg_class where oid=to_regclass('public.'||t.n))), '모두 있고 RLS 켜짐'),
    case when exists(select from tbls t where to_regclass('public.'||n) is null
      or not (select relrowsecurity from pg_class where oid=to_regclass('public.'||t.n))) then 'FAIL' else 'OK' end
  union all
  select 5, '계정 역할에 생산관리(production) 허용',
    (select pg_get_constraintdef(oid) from pg_constraint where conname='profiles_role_check'),
    case when (select pg_get_constraintdef(oid) from pg_constraint where conname='profiles_role_check') like '%production%' then 'OK' else 'FAIL' end
  union all
  select 6, '발주서 잠금 함수에 수정 통과 조건 추가',
    case when (select prosrc from pg_proc where oid=to_regprocedure('public.guard_approved_production_order_changes()')) like '%mes_order_edit_permits%' then '추가됨' else '없음' end,
    case when (select prosrc from pg_proc where oid=to_regprocedure('public.guard_approved_production_order_changes()')) like '%mes_order_edit_permits%' then 'OK' else 'FAIL' end
  union all
  select 7, '작업대기 보호 트리거 2개',
    (select count(*)::text from pg_trigger where not tgisinternal and tgname in ('mes_work_plans_removed_guard','mes_production_approvals_removed_guard'))||'개',
    case when (select count(*) from pg_trigger where not tgisinternal and tgname in ('mes_work_plans_removed_guard','mes_production_approvals_removed_guard'))=2 then 'OK' else 'FAIL' end
  union all
  select 8, '남은 수정 허가 행(0이어야 함)',
    (select count(*)::text from public.mes_order_edit_permits),
    case when (select count(*) from public.mes_order_edit_permits)=0 then 'OK' else 'FAIL' end
  union all
  select 9, '기존 데이터 유지(발주서·품목·실적 수)',
    (select count(*) from public.orders)||' / '||(select count(*) from public.order_lines)||' / '||(select count(*) from public.production_entries), 'INFO'
) r order by no;
