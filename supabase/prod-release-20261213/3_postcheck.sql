-- 운영 반영 후 확인 (읽기 전용) — 2026-12-13 묶음. 모든 줄이 OK여야 정상(INFO는 참고).
with
fns(n, sig) as (values
  ('list_production_daily','list_production_daily(date,date)'),
  ('import_ecount_sales_order', null),('match_ecount_products', null),
  ('admin_delete_mes_orders', null),('admin_delete_dispatch_requests', null),
  ('mes_process_codes','mes_process_codes()'),('mes_process_names','mes_process_names()'),
  ('approve_mes_sales_production', null),('request_mes_production_change', null),
  ('mes_work_plan_line_state','mes_work_plan_line_state(jsonb,integer)'),('edit_mes_order','edit_mes_order(uuid,jsonb,jsonb)'),
  ('can_write_stage','can_write_stage(text)'),
  ('record_production_by','record_production_by(uuid,text,numeric,uuid,uuid)'),
  ('correct_production_by','correct_production_by(uuid,text,numeric,text,uuid,uuid)'),
  ('record_production','record_production(uuid,text,numeric)'),
  ('correct_production','correct_production(uuid,text,numeric,text)'),
  ('ship_outsource','ship_outsource(uuid,text,numeric,text,text,uuid,uuid)'),
  ('cancel_outsource_ship','cancel_outsource_ship(uuid,text,numeric,text,uuid,uuid)'),
  ('receive_outsource','receive_outsource(uuid,text,numeric,uuid,uuid)'),
  ('list_mes_none_reasons','list_mes_none_reasons()'),
  ('list_mes_line_ready','list_mes_line_ready()'),
  ('set_mes_line_ready','set_mes_line_ready(uuid,boolean)'),
  ('set_mes_lines_ready','set_mes_lines_ready(uuid[],boolean)'),
  ('set_mes_orders_draft','set_mes_orders_draft(uuid[],boolean)'),
  ('list_mes_unissued_orders','list_mes_unissued_orders()'),
  ('set_mes_nav_order','set_mes_nav_order(text[])'),
  ('cancel_mes_orders','cancel_mes_orders(uuid[])'),('restore_mes_orders','restore_mes_orders(uuid[])'),('list_mes_order_alerts','list_mes_order_alerts(integer)'),
  ('can_manage_finish','can_manage_finish()'),('set_mes_finish_kind','set_mes_finish_kind(uuid[],text)'),('send_mes_finish','send_mes_finish(jsonb,date,text)'),
  ('receive_mes_finish','receive_mes_finish(jsonb,date,text)'),('cancel_mes_finish','cancel_mes_finish(uuid[])'),('cancel_mes_finish_receipts','cancel_mes_finish_receipts(uuid[])'),('list_mes_finish','list_mes_finish(integer)')),
f as (select n, coalesce(to_regprocedure('public.'||sig),
        (select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=n limit 1)) as oid from fns),
tbls(n) as (values
  ('mes_ecount_imports'),('mes_order_deletion_audit'),('mes_processes'),('mes_workstations'),('mes_workstation_processes'),
  ('mes_workstation_users'),('mes_workers'),('mes_workstation_workers'),('mes_outsource_moves'),('mes_line_ready'),
  ('mes_order_drafts'),('mes_ui_settings'),('mes_order_cancellations'),('mes_order_cancel_log'),
  ('mes_finish_kinds'),('mes_finish_shipments'),('mes_finish_receipts'))
select * from (
  select 1 as no, '새·바뀐 함수 36개' as 항목,
    coalesce('없음: '||(select string_agg(n, ', ') from f where oid is null), '모두 있음') as 결과,
    case when exists(select from f where oid is null) then 'FAIL' else 'OK' end as 판정
  union all
  select 2, '로그인 사용자 실행 권한(내부 검사 함수 제외)',
    coalesce('없음: '||(select string_agg(n, ', ') from f where oid is not null and not has_function_privilege('authenticated', oid, 'EXECUTE')), '모두 있음'),
    case when exists(select from f where oid is not null and not has_function_privilege('authenticated', oid, 'EXECUTE')) then 'FAIL' else 'OK' end
  union all
  select 3, '비로그인(anon) 실행 차단(기존부터 열린 can_write_stage·record/correct_production 제외)',
    coalesce('열림: '||(select string_agg(n, ', ') from f where oid is not null and n not in ('can_write_stage','record_production','correct_production')
      and has_function_privilege('anon', oid, 'EXECUTE')), '모두 막힘'),
    case when exists(select from f where oid is not null and n not in ('can_write_stage','record_production','correct_production')
      and has_function_privilege('anon', oid, 'EXECUTE')) then 'FAIL' else 'OK' end
  union all
  select 4, '새 표 17개 + 행 보안(RLS)',
    coalesce('문제: '||(select string_agg(n, ', ') from tbls t where to_regclass('public.'||n) is null
      or not (select relrowsecurity from pg_class where oid=to_regclass('public.'||t.n))), '모두 있고 RLS 켜짐'),
    case when exists(select from tbls t where to_regclass('public.'||n) is null
      or not (select relrowsecurity from pg_class where oid=to_regclass('public.'||t.n))) then 'FAIL' else 'OK' end
  union all
  select 5, '공정 마스터 기본 공정 10개(절단·샤링·레이저·NCT·절곡·용접·조립·도금·도장·포밍)',
    (select string_agg(name, '·' order by sort_order) from public.mes_processes),
    case when (select count(*) from public.mes_processes where code in ('cut','shear','laser','nct','bend','weld','assemble','plate','paint','form'))=10 then 'OK' else 'FAIL' end
  union all
  select 6, '공정 코드 연결(line_stages·profiles·실적·실적취소 → 공정 마스터)',
    (select count(*)::text from pg_constraint where conname in ('line_stages_stage_fkey','profiles_stage_fkey','production_entries_stage_fkey','production_corrections_stage_fkey'))||'개',
    case when (select count(*) from pg_constraint where conname in ('line_stages_stage_fkey','profiles_stage_fkey','production_entries_stage_fkey','production_corrections_stage_fkey'))=4 then 'OK' else 'FAIL' end
  union all
  select 7, '실적에 작업장·처리자 칸',
    (select count(*)::text from information_schema.columns where table_schema='public' and table_name in ('production_entries','production_corrections') and column_name in ('workstation_id','worker_id'))||'개',
    case when (select count(*) from information_schema.columns where table_schema='public' and table_name in ('production_entries','production_corrections') and column_name in ('workstation_id','worker_id'))=4 then 'OK' else 'FAIL' end
  union all
  select 8, '실적 등록·취소에 공정 순서 검사 포함',
    case when (select prosrc from pg_proc where oid=to_regprocedure('public.record_production(uuid,text,numeric)')) like '%check_mes_stage_flow%'
      and (select prosrc from pg_proc where oid=to_regprocedure('public.correct_production(uuid,text,numeric,text)')) like '%check_mes_stage_flow%' then '포함' else '없음' end,
    case when (select prosrc from pg_proc where oid=to_regprocedure('public.record_production(uuid,text,numeric)')) like '%check_mes_stage_flow%'
      and (select prosrc from pg_proc where oid=to_regprocedure('public.correct_production(uuid,text,numeric,text)')) like '%check_mes_stage_flow%' then 'OK' else 'FAIL' end
  union all
  select 9, '기존 데이터 유지(발주서·품목·실적·실적취소 수)',
    (select count(*) from public.orders)||' / '||(select count(*) from public.order_lines)||' / '||(select count(*) from public.production_entries)||' / '||(select count(*) from public.production_corrections), 'INFO'
  union all
  select 10, '자동 처리 트리거 7개(임시저장 발주서 작업지시 막기, 출고완료 → 품목 완료, 취소된 발주서 막기 4개, 후처리 나가 있는 품목 삭제 막기)',
    (select count(*)::text from pg_trigger t where not t.tgisinternal and t.tgenabled<>'D'
      and (t.tgname, t.tgrelid) in (('mes_block_draft_instruct', to_regclass('public.mes_production_approvals')), ('mes_dispatch_marks_lines_done', to_regclass('public.dispatch_requests')),
        ('mes_order_cancelled_guard', to_regclass('public.orders')), ('mes_order_cancelled_guard', to_regclass('public.dispatch_requests')), ('mes_order_cancelled_guard', to_regclass('public.dispatch_request_items')), ('mes_order_cancelled_guard', to_regclass('public.mes_line_ready')),
        ('mes_finish_away_guard', to_regclass('public.order_lines'))))||'개',
    case when (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled<>'D'
      and (t.tgname, t.tgrelid) in (('mes_block_draft_instruct', to_regclass('public.mes_production_approvals')), ('mes_dispatch_marks_lines_done', to_regclass('public.dispatch_requests')),
        ('mes_order_cancelled_guard', to_regclass('public.orders')), ('mes_order_cancelled_guard', to_regclass('public.dispatch_requests')), ('mes_order_cancelled_guard', to_regclass('public.dispatch_request_items')), ('mes_order_cancelled_guard', to_regclass('public.mes_line_ready')),
        ('mes_finish_away_guard', to_regclass('public.order_lines'))))=7 then 'OK' else 'FAIL' end
  union all
  select 11, '완료로 표시된 품목 / 전체 품목',
    (select count(*) from public.mes_line_ready)||' / '||(select count(*) from public.order_lines), 'INFO'
) r order by no;
