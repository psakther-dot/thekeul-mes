-- 운영 반영 전 사전 점검 (읽기 전용: 아무것도 바꾸지 않음)
-- 판정: OK = 진행 가능, STOP = 반영하면 안 됨(원인 확인), INFO = 참고
-- 기준: 2026-12-05 운영 구조 덤프 + 테스트 DB에 적용·확인한 migration 6개

with
need_tables(n) as (values
  ('orders'),('order_lines'),('line_stages'),('line_prices'),('profiles'),('production_entries'),('production_corrections'),
  ('mes_sales_orders'),('mes_production_approvals'),('mes_production_change_permits'),('mes_production_changes'),
  ('mes_production_templates'),('mes_order_delete_requests'),('dispatch_request_items'),('dispatch_request_additions'),
  ('stock_movements'),('order_attachments'),('order_shipment_status_history')),
new_objs(n) as (values
  ('mes_work_plans'),('mes_work_plan_history'),('line_work_notes'),('mes_work_queue_removals'),
  ('mes_work_queue_entries'),('mes_order_edit_permits'),('mes_order_edit_history')),
fn(name, body) as (
  select p.proname, md5(replace(p.prosrc, chr(13), '')) from pg_proc p join pg_namespace s on s.oid=p.pronamespace
  where s.nspname='public' and p.proname in ('guard_approved_production_order_changes','can_write_stage','can_read'))
select * from (
  select 1 as no, '테스트 DB가 아닌지' as 항목,
    case when exists(select from auth.users where email='admin@local.test') then '테스트 계정(admin@local.test)이 있음' else '테스트 계정 없음' end as 결과,
    case when exists(select from auth.users where email='admin@local.test') then 'STOP' else 'OK' end as 판정
  union all
  select 2, '이미 반영된 적 없는지',
    coalesce((select string_agg(n, ', ') from new_objs where to_regclass('public.'||n) is not null), '새 표 없음'),
    case when exists(select from new_objs where to_regclass('public.'||n) is not null) then 'STOP' else 'OK' end
  union all
  select 3, '필요한 기존 표',
    coalesce('없음: '||(select string_agg(n, ', ') from need_tables where to_regclass('public.'||n) is null), '모두 있음'),
    case when exists(select from need_tables where to_regclass('public.'||n) is null) then 'STOP' else 'OK' end
  union all
  select 4, '필요한 기존 함수(can_read, auth.uid)',
    case when exists(select from fn where name='can_read') and to_regprocedure('auth.uid()') is not null then '모두 있음' else '없음' end,
    case when exists(select from fn where name='can_read') and to_regprocedure('auth.uid()') is not null then 'OK' else 'STOP' end
  union all
  select 5, '발주서 잠금 함수가 12-05 운영본 그대로인지',
    coalesce((select body from fn where name='guard_approved_production_order_changes'), '함수 없음'),
    case when (select body from fn where name='guard_approved_production_order_changes')='380a13c180d3d3d2001bf73efa6e8254' then 'OK' else 'STOP' end
  union all
  select 6, '공정 쓰기 권한 함수가 12-05 운영본 그대로인지',
    coalesce((select body from fn where name='can_write_stage'), '함수 없음'),
    case when (select body from fn where name='can_write_stage')='c9b076cdd999feb05b9746b724b54c4f' then 'OK' else 'STOP' end
  union all
  select 7, '계정 역할 허용값(반영 후 production 추가됨)',
    coalesce((select pg_get_constraintdef(oid) from pg_constraint where conname='profiles_role_check'), '제약 없음'),
    case when exists(select from pg_constraint where conname='profiles_role_check') then 'OK' else 'STOP' end
  union all
  select 8, '계정 수(역할별)',
    coalesce((select string_agg(role||' '||c, ', ' order by role) from (select role, count(*) c from public.profiles group by role) x), '0'), 'INFO'
  union all
  select 9, '반영 후 "작업지시 전"에 보일 주문서 수',
    (select count(*)::text from public.mes_sales_orders s where jsonb_typeof(s.lines)='array'
       and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
       and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id))||'건', 'INFO'
  union all
  select 10, '작업지시(생산 승인)된 발주서 수',
    (select count(*)::text from public.mes_production_approvals)||'건', 'INFO'
  union all
  select 11, 'DB 버전', current_setting('server_version'), 'INFO'
  union all
  select 12, '기존 데이터(발주서·품목·실적 수, 반영 후 같아야 함)',
    (select count(*) from public.orders)||' / '||(select count(*) from public.order_lines)||' / '||(select count(*) from public.production_entries), 'INFO'
) r order by no;
