-- 운영 반영 전 사전 점검 (읽기 전용: 아무것도 바꾸지 않음) — 2026-12-13 묶음(2026-12-22 갱신: 29개)
-- 판정: OK = 진행 가능, STOP = 반영하면 안 됨(원인 확인), INFO = 참고
-- 기준: 2026-12-05 운영 구조 덤프 + 2026-12-06 묶음(운영 반영 완료)
-- 함수 비교는 주석·공백을 뺀 본문 md5(운영에서 누가 따로 고쳤으면 STOP → 덮어쓰지 않음)

with
norm(name, h) as (
  select p.proname, md5(regexp_replace(regexp_replace(replace(p.prosrc, chr(13), ''), '--[^\n]*', '', 'g'), '\s+', '', 'g'))
  from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public'),
expect(name, h) as (values
  ('approve_mes_sales_production','8e46443af7fc17d65f247eb446165001'),
  ('can_write_stage','f569681308df5fbec3c7d20e307cd568'),
  ('correct_production','903f747495a6a2fb7e0701cb6c821210'),
  ('create_dispatch_request','cf01e44afb87fa948b5260939579f3be'),
  ('edit_mes_order','17af68ac4bcf680f04b0a15a87d468d7'),
  ('list_mes_unissued_orders','99db544384c3ce2d6eab46c7b27d7cf7'),
  ('list_production_daily','5daab878e39d15e59b055d04939b0a19'),
  ('mes_work_plan_line_state','435b365b7e154147bfe0cdf6cfda3927'),
  ('record_production','c23a7a342497176ae30dc5b0cffb0fac'),
  ('request_mes_production_change','01a9d2832bbc7c2eb32293aad3ec557b')),
newfns(name) as (values
  ('admin_delete_dispatch_requests'),('admin_delete_mes_orders'),('cancel_outsource_ship'),('check_mes_outsource'),
  ('check_mes_production_template_stages'),('check_mes_stage_flow'),('check_mes_work_actor'),('correct_production_by'),
  ('import_ecount_sales_order'),('match_ecount_products'),('mes_outsource_shipped'),('mes_process_codes'),('mes_process_names'),
  ('mes_stage_net'),('receive_outsource'),('record_production_by'),('ship_outsource'),('list_mes_none_reasons'),('list_mes_line_ready'),('set_mes_line_ready'),('set_mes_lines_ready'),
  ('set_mes_orders_draft'),('mes_block_draft_instruct'),('set_mes_nav_order'),('mes_dispatch_marks_lines_done'),
  ('cancel_mes_orders'),('restore_mes_orders'),('list_mes_order_alerts'),('guard_mes_order_cancelled'),('mes_order_edit_changes'),
  ('can_manage_finish'),('mes_finish_left'),('set_mes_finish_kind'),('send_mes_finish'),('receive_mes_finish'),('cancel_mes_finish'),('cancel_mes_finish_receipts'),('list_mes_finish'),('guard_mes_finish_away'),
  ('mes_stock_norm'),('mes_stock_on_hand'),('mes_stock_reserved'),('list_mes_stock'),('save_mes_stock_item'),('record_mes_stock_move'),('mes_stock_allocate_on_instruct'),
  ('mes_stock_consume_on_dispatch'),('mes_stock_release_on_cancel'),('list_mes_stock_cancel_candidates'),('skip_mes_stock_cancel_candidate'),('mes_stock_match'),('search_mes_stock_products'),
  ('list_mes_stock_products'),('set_mes_stock_product'),('set_mes_stock_products'),('get_mes_order_stock'),('get_mes_order_date'),('can_manage_purchase'),('list_mes_purchase_requests'),
  ('create_mes_purchase_requests'),('set_mes_purchase_status'),('receive_mes_purchase_request'),('unreceive_mes_purchase_request'),('list_mes_purchase_vendors'),('save_mes_purchase_vendor'),
  ('create_mes_purchase_order'),('resend_mes_purchase_order'),('list_mes_purchase_orders'),('save_mes_purchase_company')),
six(code) as (values ('cut'),('bend'),('weld'),('plate'),('paint'),('form')),
used(src, code) as (
  select 'line_stages', stage from public.line_stages
  union all select 'profiles', stage from public.profiles where stage is not null
  union all select 'production_entries', stage from public.production_entries
  union all select 'production_corrections', stage from public.production_corrections)
select * from (
  select 1 as no, '테스트 DB가 아닌지' as 항목,
    case when exists(select from auth.users where email='admin@local.test') then '테스트 계정(admin@local.test)이 있음' else '테스트 계정 없음' end as 결과,
    case when exists(select from auth.users where email='admin@local.test') then 'STOP' else 'OK' end as 판정
  union all
  select 2, '12-06 묶음이 반영된 DB인지(작업대기 표)',
    case when to_regclass('public.mes_work_plans') is not null then '있음' else '없음' end,
    case when to_regclass('public.mes_work_plans') is not null then 'OK' else 'STOP' end
  union all
  select 3, '이번 묶음이 이미 반영된 적 없는지',
    coalesce((select string_agg(n, ', ') from (values ('mes_processes'),('mes_workstations'),('mes_outsource_moves'),('mes_line_ready'),('mes_order_drafts'),('mes_ui_settings'),('mes_order_cancellations'),('mes_finish_shipments'),('mes_stock_items'),('mes_stock_moves'),('mes_stock_allocations'),('mes_purchase_requests'),('mes_purchase_orders'),('mes_purchase_vendors')) v(n) where to_regclass('public.'||n) is not null), '새 표 없음'),
    case when exists(select from (values ('mes_processes'),('mes_workstations'),('mes_outsource_moves'),('mes_line_ready'),('mes_order_drafts'),('mes_ui_settings'),('mes_order_cancellations'),('mes_finish_shipments'),('mes_stock_items'),('mes_stock_moves'),('mes_stock_allocations'),('mes_purchase_requests'),('mes_purchase_orders'),('mes_purchase_vendors')) v(n) where to_regclass('public.'||n) is not null) then 'STOP' else 'OK' end
  union all
  select 4, '바뀌는 기존 함수 10개가 알려진 운영본 그대로인지',
    coalesce('다름/없음: '||(select string_agg(e.name, ', ') from expect e left join norm n on n.name=e.name where n.h is distinct from e.h), '모두 같음'),
    case when exists(select from expect e left join norm n on n.name=e.name where n.h is distinct from e.h) then 'STOP' else 'OK' end
  union all
  select 5, '새로 만들 함수 중 이미 있는 것(있으면 새 내용으로 바뀜)',
    coalesce((select string_agg(f.name, ', ') from newfns f where exists(select from norm n where n.name=f.name)), '없음'), 'INFO'
  union all
  select 6, '쓰이는 공정 코드가 기존 6개뿐인지(공정 마스터 연결 조건)',
    coalesce('그 외: '||(select string_agg(distinct src||':'||code, ', ') from used where code not in (select code from six)), '6개뿐'),
    case when exists(select from used where code not in (select code from six)) then 'STOP' else 'OK' end
  union all
  select 7, '필요한 기존 함수(is_admin, can_read, auth.uid)',
    case when exists(select from norm where name='is_admin') and exists(select from norm where name='can_read') and to_regprocedure('auth.uid()') is not null then '모두 있음' else '없음' end,
    case when exists(select from norm where name='is_admin') and exists(select from norm where name='can_read') and to_regprocedure('auth.uid()') is not null then 'OK' else 'STOP' end
  union all
  select 8, '계정 수(역할별, 작업자는 담당 공정별)',
    coalesce((select string_agg(k||' '||c, ', ' order by k) from (select role||coalesce('('||stage||')','') k, count(*) c from public.profiles group by 1) x), '0'), 'INFO'
  union all
  select 9, '작업대기 저장분 중 "절단"만 지정된 품목이 있는 작업지시서(반영 후 샤링·레이저·NCT 다시 골라야 작업지시 가능)',
    (select count(*)::text from public.mes_work_plans w where exists(select from jsonb_array_elements(case when jsonb_typeof(w.lines)='array' then w.lines else '[]'::jsonb end) l
       where l->'stages' ? 'cut'))||'건', 'INFO'
  union all
  select 10, 'DB 버전', current_setting('server_version'), 'INFO'
  union all
  select 12, '뒤 공정 실적이 앞 공정보다 많은 품목(반영 후 이 품목은 앞 공정을 먼저 채워야 뒤 공정 추가 등록 가능)',
    (with net as (
       select s.line_id, s.stage, s.sort_order,
         coalesce((select sum(qty) from public.production_entries e where e.line_id=s.line_id and e.stage=s.stage),0)
         - coalesce((select sum(qty) from public.production_corrections c where c.line_id=s.line_id and c.stage=s.stage),0) as q
       from public.line_stages s),
     pair as (select n.line_id, n.q, lag(n.q) over (partition by n.line_id order by n.sort_order) as prev_q from net n)
     select count(distinct line_id)::text from pair where prev_q is not null and q > prev_q)||'품목', 'INFO'
  union all
  select 11, '기존 데이터(발주서·품목·실적·실적취소 수, 반영 후 같아야 함)',
    (select count(*) from public.orders)||' / '||(select count(*) from public.order_lines)||' / '||(select count(*) from public.production_entries)||' / '||(select count(*) from public.production_corrections), 'INFO'
  union all
  select 13, '출하 담당자(dispatch_handlers) 수 — 이 사람들과 관리자만 완료 체크 가능, 후처리 보내기·입고는 이 사람들과 관리자·생산관리',
    (select count(*)::text from public.dispatch_handlers)||'명', 'INFO'
  union all
  select 14, '작업지시됐지만 발주수량 전부 출고완료된 품목(반영하면 자동으로 완료 표시) / 전체 품목',
    (select count(*)::text from public.order_lines l where l.order_qty <= (select sum(i.qty) from public.dispatch_request_items i
       join public.dispatch_requests r on r.id=i.request_id where i.line_id=l.id and r.status='dispatched' and r.dispatched_by is not null and r.dispatched_at is not null))
    ||' / '||(select count(*) from public.order_lines), 'INFO'
  union all
  select 15, '작업대기에서 "삭제됨"으로 빼 둔 발주서(새 화면에서는 발주서 조회의 취소 탭에 보임)',
    (select count(*)::text from public.mes_work_queue_removals)||'건', 'INFO'
  union all
  select 16, '이카운트 품목 수(품목관리·재고 품목 찾기에 씀) / 단가가 0보다 큰 품목 줄(발주서 조회 금액 보기)',
    (select count(*) from public.ecount_products)||' / '||(select count(*) from public.line_prices where coalesce(unit_price,0)>0 or coalesce(amount,0)>0), 'INFO'
) r order by no;
