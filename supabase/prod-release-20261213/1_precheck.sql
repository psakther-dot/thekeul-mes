-- 운영 반영 전 사전 점검 (읽기 전용: 아무것도 바꾸지 않음) — 2026-12-13 묶음(2026-12-22 갱신, 2027-01-03 갱신: 53개)
-- 판정: OK = 진행 가능, STOP = 반영하면 안 됨(원인 확인), INFO = 참고
-- 기준: 2026-12-05 운영 구조 덤프 + 2026-12-06 묶음(운영 반영 완료)
-- 함수 비교는 주석·공백을 뺀 본문 md5(운영에서 누가 따로 고쳤으면 STOP → 덮어쓰지 않음)

with
norm(name, h) as (
  select p.proname, md5(regexp_replace(regexp_replace(replace(p.prosrc, chr(13), ''), '--[^\n]*', '', 'g'), '\s+', '', 'g'))
  from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public'),
expect(name, h) as (values
  ('add_to_dispatch_request','53a8c4286d9173bb00ef868fdf85c05e'),
  ('approve_mes_sales_production','8e46443af7fc17d65f247eb446165001'),
  ('bulk_set_order_shipment_status','0672dc5554de76b02016a6069dd9749e'),
  ('can_plan_work','405427e24df973913fc984dc3faff1ac'),
  ('can_read','25b9ed5189c633f42c5cf2efa2d4bee1'),
  ('can_read_prices','41daf50bb4d83dfdea60e12c50459b55'),
  ('can_write_stage','f569681308df5fbec3c7d20e307cd568'),
  ('correct_production','903f747495a6a2fb7e0701cb6c821210'),
  ('create_dispatch_request','cf01e44afb87fa948b5260939579f3be'),
  ('edit_mes_order','17af68ac4bcf680f04b0a15a87d468d7'),
  ('get_mes_project_request','b398401853832481213a80413e446dd8'),
  ('guard_mes_order_update','edf138dbbb949ca966b018969279dbc8'),
  ('instruct_mes_work_order','75a3e1fd14f6f384a01705d04607fa00'),
  ('is_admin','c61b05cff7329bb0460b9b5bd82981ea'),
  ('list_mes_unissued_orders','99db544384c3ce2d6eab46c7b27d7cf7'),
  ('list_mes_work_queue','628573d73257a606c5d585aaf97dade7'),
  ('list_production_daily','5daab878e39d15e59b055d04939b0a19'),
  ('manage_dispatch_request','5143223ae6f261fb66e6d7d3d7afd607'),
  ('mes_work_plan_line_state','435b365b7e154147bfe0cdf6cfda3927'),
  ('process_dispatch_request','4908495e1fee37de612b2b42a55ade9d'),
  ('record_production','c23a7a342497176ae30dc5b0cffb0fac'),
  ('remove_mes_work_queue','3e270d9f125f8c23572fb0e0a42d2dd6'),
  ('request_mes_order_deletion','388c27b01cb1b895f49ba83a46cf65e7'),
  ('request_mes_production_change','01a9d2832bbc7c2eb32293aad3ec557b'),
  ('request_mes_project','7225d19c3ab8f3d5122205d8238bd775'),
  ('restore_mes_work_queue','e91c9600eb54682bf40cf92819a679b8'),
  ('return_mes_orders_to_queue','79d30fb6cbf5e6202862c599d5c9112f'),
  ('save_mes_sales_order','691777412a046f23b9e4699e505daf72'),
  ('save_mes_work_plan','9da7413280282b1d6be8ba7fdd003c23'),
  ('send_mes_orders_to_queue','53ff416f9de9d1e1cad26e9746adaade')),
newfns(name) as (values
  ('ack_mes_dispatch_edit'),('add_mes_dispatch_photo'),('add_mes_kiosk_stock'),('admin_delete_dispatch_requests'),('admin_delete_mes_orders'),('apply_mes_order_prices'),
  ('can_attach_order'),('can_handle_dispatch'),('can_handoff_sales'),('can_manage_finish'),('can_manage_purchase'),('can_note_dispatch'),
  ('can_sales_order'),('cancel_mes_finish'),('cancel_mes_finish_receipts'),('cancel_mes_orders'),('cancel_outsource_ship'),('check_mes_outsource'),
  ('check_mes_production_template_stages'),('check_mes_stage_flow'),('check_mes_work_actor'),('claim_mes_push'),('correct_production_by'),('count_mes_dispatch_photos'),
  ('create_mes_account'),('create_mes_purchase_order'),('create_mes_purchase_requests'),('create_mes_stock_purchase_requests'),('create_mes_tasks'),('delete_mes_dispatch_photo'),
  ('delete_mes_purchase_requests'),('delete_mes_purchase_vendor'),('drop_mes_push_device'),('edit_mes_dispatch_request'),('edit_mes_order_priced'),('edit_mes_unissued_order'),
  ('edit_mes_unissued_order_priced'),('fill_mes_direct_dispatch'),('fill_mes_order_prices'),('find_mes_kiosk_stock'),('finish_mes_push'),('get_mes_company_seal'),
  ('get_mes_dispatch_detail'),('get_mes_inbox'),('get_mes_order_date'),('get_mes_order_stock'),('get_mes_push'),('get_mes_unissued_for_edit'),
  ('get_mes_unissued_prices'),('guard_mes_finish_away'),('guard_mes_order_cancelled'),('has_mes_perm'),('import_ecount_sales_order'),('list_mes_account_changes'),
  ('list_mes_accounts'),('list_mes_finish'),('list_mes_line_ready'),('list_mes_none_reasons'),('list_mes_order_alerts'),('list_mes_purchase_orders'),
  ('list_mes_purchase_receipts'),('list_mes_purchase_requests'),('list_mes_purchase_vendors'),('list_mes_sales_handoffs'),('list_mes_stock'),('list_mes_stock_cancel_candidates'),
  ('list_mes_stock_products'),('list_mes_task_targets'),('list_mes_tasks'),('mark_mes_sales_handoffs'),('match_ecount_products'),('mes_block_draft_instruct'),
  ('mes_dispatch_marks_lines_done'),('mes_dispatch_method_name'),('mes_finish_good'),('mes_finish_left'),('mes_finish_settled'),('mes_instruct_keep_header'),
  ('mes_is_contact'),('mes_notice_on_change'),('mes_notice_on_shipped'),('mes_notify'),('mes_order_edit_changes'),('mes_outsource_shipped'),
  ('mes_perm_codes'),('mes_pre_request'),('mes_process_codes'),('mes_process_names'),('mes_push_add'),('mes_push_get_config'),
  ('mes_push_group'),('mes_push_on_notice'),('mes_push_on_task'),('mes_push_poke'),('mes_push_setup'),('mes_push_tick'),
  ('mes_role_perms'),('mes_sales_amount'),('mes_sales_snapshot'),('mes_stage_net'),('mes_stock_allocate_on_instruct'),('mes_stock_consume_on_dispatch'),
  ('mes_stock_match'),('mes_stock_norm'),('mes_stock_on_hand'),('mes_stock_release_on_cancel'),('mes_stock_reserved'),('mes_task_json'),
  ('mes_task_mine'),('mes_unissued_edit_block'),('mes_users_with'),('read_mes_notices'),('receive_mes_finish'),('receive_mes_purchase_request'),
  ('receive_outsource'),('record_mes_stock_move'),('record_production_by'),('resend_mes_purchase_order'),('restore_mes_orders'),('save_mes_account'),
  ('save_mes_company_seal'),('save_mes_dispatch_info'),('save_mes_order_line_prices'),('save_mes_purchase_company'),('save_mes_purchase_vendor'),('save_mes_push_device'),
  ('save_mes_push_setting'),('save_mes_sales_config'),('save_mes_sales_slip'),('save_mes_stock_item'),('search_mes_stock_products'),('send_mes_finish'),
  ('set_mes_account_password'),('set_mes_accounts_active'),('set_mes_finish_kind'),('set_mes_line_ready'),('set_mes_lines_ready'),('set_mes_nav_order'),
  ('set_mes_orders_draft'),('set_mes_purchase_status'),('set_mes_purchase_vendor_active'),('set_mes_stock_product'),('set_mes_stock_products'),('set_mes_task'),
  ('ship_mes_dispatch'),('ship_mes_orders_direct'),('ship_outsource'),('skip_mes_finish'),('skip_mes_stock_cancel_candidate'),('sync_mes_line_amount'),
  ('test_mes_push'),('unconfirm_mes_dispatch'),('undo_mes_direct_dispatch'),('undo_mes_dispatch'),('undo_mes_kiosk_stock'),('unreceive_mes_purchase_request'),
  ('unskip_mes_finish'),('update_mes_purchase_requests')),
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
    coalesce((select string_agg(n, ', ') from (values ('mes_account_changes'),('mes_company_seal'),('mes_dispatch_changes'),('mes_dispatch_photos'),('mes_ecount_imports'),('mes_finish_kinds'),('mes_finish_receipts'),('mes_finish_shipments'),('mes_finish_skips'),('mes_line_ready'),('mes_notice_to'),('mes_notices'),('mes_order_cancel_log'),('mes_order_cancellations'),('mes_order_deletion_audit'),('mes_order_drafts'),('mes_order_prices'),('mes_outsource_moves'),('mes_processes'),('mes_purchase_orders'),('mes_purchase_receipts'),('mes_purchase_requests'),('mes_purchase_vendors'),('mes_push_config'),('mes_push_devices'),('mes_push_jobs'),('mes_push_settings'),('mes_request_keys'),('mes_sales_handoffs'),('mes_sales_slips'),('mes_stock_allocations'),('mes_stock_items'),('mes_stock_moves'),('mes_tasks'),('mes_ui_settings'),('mes_unissued_order_edits'),('mes_weather_cache'),('mes_workers'),('mes_workstation_processes'),('mes_workstation_users'),('mes_workstation_workers'),('mes_workstations')) v(n) where to_regclass('public.'||n) is not null), '새 표 없음'),
    case when exists(select from (values ('mes_account_changes'),('mes_company_seal'),('mes_dispatch_changes'),('mes_dispatch_photos'),('mes_ecount_imports'),('mes_finish_kinds'),('mes_finish_receipts'),('mes_finish_shipments'),('mes_finish_skips'),('mes_line_ready'),('mes_notice_to'),('mes_notices'),('mes_order_cancel_log'),('mes_order_cancellations'),('mes_order_deletion_audit'),('mes_order_drafts'),('mes_order_prices'),('mes_outsource_moves'),('mes_processes'),('mes_purchase_orders'),('mes_purchase_receipts'),('mes_purchase_requests'),('mes_purchase_vendors'),('mes_push_config'),('mes_push_devices'),('mes_push_jobs'),('mes_push_settings'),('mes_request_keys'),('mes_sales_handoffs'),('mes_sales_slips'),('mes_stock_allocations'),('mes_stock_items'),('mes_stock_moves'),('mes_tasks'),('mes_ui_settings'),('mes_unissued_order_edits'),('mes_weather_cache'),('mes_workers'),('mes_workstation_processes'),('mes_workstation_users'),('mes_workstation_workers'),('mes_workstations')) v(n) where to_regclass('public.'||n) is not null) then 'STOP' else 'OK' end
  union all
  select 4, '바뀌는 기존 함수 30개가 알려진 운영본 그대로인지',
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
  union all
  select 17, '푸시 알림에 필요한 Supabase 확장(pg_net, pg_cron)·암호 함수(pgcrypto)',
    (select count(*) from pg_available_extensions where name in ('pg_net','pg_cron'))||'개 / '||case when to_regprocedure('extensions.crypt(text,text)') is null then '없음' else '있음' end,
    case when (select count(*) from pg_available_extensions where name in ('pg_net','pg_cron'))=2 and to_regprocedure('extensions.crypt(text,text)') is not null then 'OK' else 'STOP' end
) r order by no;
