-- 운영의 발주·생산·출하·판매·구매·재고 자료를 지우고 테스트 자료로 바꾼다. copy-test-to-prod.ps1이 백업 뒤 한 묶음(트랜잭션)으로 실행한다.
-- 그대로 두는 것: 로그인 계정(비밀번호 포함)·직원 권한, 이카운트 거래처·품목·담당자, 공정·작업장, 삭제 기록, 첨부파일 원본.
-- 비우기만 하는 것: 알림·업무요청, 중복 저장 확인 기록.
-- 테스트 계정 → 운영 계정: 로그인 아이디가 같으면 그 계정, 없으면 새로 만든다(무작위 비밀번호라 관리자가 정해 주기 전에는 로그인 안 됨). 시험용(@local.test) 계정은 옮기지 않고 운영 관리자로 바꿔 적는다.
-- 앞에서 _mes_in(d jsonb) 임시 표에 자료를 넣어 둔다.
do $rep$
declare
  d jsonb; t text; cols text; n integer; r record; v_admin uuid; v_to uuid; v_new integer := 0; v_seq text;
  tabs constant text[] := array['orders','order_lines','line_prices','line_stages','line_work_notes','order_attachments','order_shipment_status_history','dispatch_requests','dispatch_request_items','dispatch_request_additions','dispatch_status_history','mes_dispatch_changes','mes_dispatch_photos','mes_sales_orders','mes_sales_handoffs','mes_sales_slips','mes_ecount_imports','mes_ecount_transmissions','mes_production_approvals','mes_production_changes','mes_production_change_permits','mes_order_delete_requests','mes_order_drafts','mes_order_edit_history','mes_order_edit_permits','mes_order_prices','mes_order_cancellations','mes_order_cancel_log','mes_unissued_order_edits','mes_work_plans','mes_work_plan_history','mes_work_queue_entries','mes_work_queue_removals','mes_line_ready','mes_finish_kinds','mes_finish_shipments','mes_finish_receipts','mes_finish_skips','mes_outsource_moves','production_entries','production_corrections','mes_stock_items','mes_stock_moves','mes_stock_allocations','stock_movements','mes_purchase_vendors','mes_purchase_orders','mes_purchase_requests','mes_purchase_receipts','mes_company_seal'];
  empties constant text[] := array['mes_notices','mes_notice_to','mes_tasks','mes_request_keys'];
begin
  select i.d into strict d from _mes_in i;
  if exists(select from auth.users where email like '%@local.test') then raise exception '테스트 DB입니다(@local.test 계정 있음). 운영 DB 주소인지 확인하세요.'; end if;
  if to_regclass('public.mes_push_config') is null then raise exception '53개 묶음이 아직 반영되지 않은 DB입니다. apply-prod.ps1을 먼저 실행하세요.'; end if;
  if jsonb_array_length(d->'tables'->'orders') = 0 then raise exception '테스트 발주서가 0건입니다. 멈춥니다.'; end if;
  if jsonb_array_length(d->'tables'->'order_attachments') + jsonb_array_length(d->'tables'->'mes_dispatch_photos') > 0 then raise exception '첨부파일·출하 사진이 있는 자료는 옮길 수 없습니다.'; end if;
  foreach t in array tabs loop if d->'tables'->t is null then raise exception '자료에 표가 없습니다: %', t; end if; end loop;
  select p.user_id into v_admin from public.profiles p where p.role = 'admin' and p.active order by p.created_at, p.user_id limit 1;
  if v_admin is null then raise exception '운영에 관리자 계정이 없습니다.'; end if;

  create temp table _mes_map(old uuid primary key, new uuid not null) on commit drop;
  for r in select * from jsonb_to_recordset(d->'users') x(id uuid, email text, role text, name text, dept text, perms text[], active boolean) loop
    v_to := null;
    if r.email like '%@local.test' then v_to := v_admin;
    else
      select id into v_to from auth.users where lower(email) = r.email;
      if v_to is null then
        if r.role = 'admin' then raise exception '테스트에만 있는 관리자 계정은 옮기지 않습니다.'; end if;
        v_to := gen_random_uuid(); v_new := v_new + 1;
        insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, banned_until)
          values ('00000000-0000-0000-0000-000000000000', v_to, 'authenticated', 'authenticated', r.email, extensions.crypt(gen_random_uuid()::text||gen_random_uuid()::text, extensions.gen_salt('bf', 10)), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', case when r.active then null else '2999-12-31'::timestamptz end);
        insert into auth.identities(id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
          values (gen_random_uuid(), v_to, v_to::text, 'email', jsonb_build_object('sub', v_to::text, 'email', r.email, 'email_verified', true), now(), now(), now());
        insert into public.profiles(user_id, display_name, role, dept, perms, active) values (v_to, r.name, r.role, r.dept, r.perms, r.active);
        insert into public.mes_account_changes(user_id, kind, detail, changed_by) values (v_to, 'create', '[]', v_admin);
      end if;
    end if;
    insert into _mes_map values (r.id, v_to);
  end loop;

  -- CASCADE를 쓰지 않는다: 목록에 없는 표가 걸려 있으면 멈추고 전부 취소된다.
  execute 'truncate '||(select string_agg(format('public.%I', x), ', ') from unnest(tabs||empties) x);

  -- 넣는 동안만 자동 처리(트리거: 알림·재고 예약 등)를 멈춘다. 연결은 아래에서 직접 검사한다.
  set local session_replication_role = replica;
  foreach t in array tabs loop
    select string_agg(quote_ident(column_name), ',' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = t and is_generated = 'NEVER';
    execute format('insert into public.%1$I(%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, cols) using d->'tables'->t;
    for r in select column_name c from information_schema.columns where table_schema = 'public' and table_name = t and data_type = 'uuid' loop
      execute format('update public.%I x set %I = m.new from _mes_map m where x.%2$I = m.old and m.new <> m.old', t, r.c);
    end loop;
    execute format('select count(*) from public.%I', t) into n;
    if n <> jsonb_array_length(d->'tables'->t) then raise exception '개수가 다릅니다: %', t; end if;
    for r in select column_name c from information_schema.columns where table_schema = 'public' and table_name = t and is_identity = 'YES' loop
      v_seq := pg_get_serial_sequence(format('public.%I', t), r.c);
      execute format('select setval(%L, greatest((select coalesce(max(%I), 0) from public.%I), 1))', v_seq, r.c, t);
    end loop;
  end loop;

  insert into public.mes_ui_settings select (jsonb_populate_record(null::public.mes_ui_settings, s)).* from jsonb_array_elements(d->'settings') s
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  update public.mes_ui_settings x set updated_by = m.new from _mes_map m where x.updated_by = m.old;
  -- 번호표는 둘 중 큰 쪽: 운영에서 이미 쓴 번호를 다시 쓰지 않는다.
  insert into public.mes_sales_counters select (jsonb_populate_record(null::public.mes_sales_counters, s)).* from jsonb_array_elements(coalesce(d->'counters','[]')) s
    on conflict (ym) do update set last_no = greatest(mes_sales_counters.last_no, excluded.last_no);
  set local session_replication_role = origin;

  -- 연결 검사: 넣은 표의 모든 외래키에 짝이 있어야 한다.
  for r in select c.conname, c.conrelid::regclass child, c.confrelid::regclass parent,
      (select string_agg(format('p.%I = x.%I', pa.attname, ca.attname), ' and ') from unnest(c.conkey, c.confkey) k(a, b) join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = k.a join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = k.b) j,
      (select string_agg(format('x.%I is not null', ca.attname), ' and ') from unnest(c.conkey) k(a) join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = k.a) nn
    from pg_constraint c where c.contype = 'f' and c.conrelid in (select to_regclass('public.'||x) from unnest(tabs||array['mes_ui_settings']) x) loop
    execute format('select count(*) from %s x where %s and not exists(select from %s p where %s)', r.child, r.nn, r.parent, r.j) into n;
    if n > 0 then raise exception '연결이 끊긴 자료 %건: % (%)', n, r.child, r.conname; end if;
  end loop;
  perform set_config('mes.rep_new', v_new::text, true);
end $rep$;
select '발주서 '||(select count(*) from public.orders)||' / 품목 '||(select count(*) from public.order_lines)||' / 출고요청 '||(select count(*) from public.dispatch_requests)||' / 재고 품목 '||(select count(*) from public.mes_stock_items)
  ||' / 새로 만든 계정 '||current_setting('mes.rep_new')||' / 이카운트 품목에 없는 재고 코드 '||(select count(*) from public.mes_stock_items s where s.item_code is not null and not exists(select from public.ecount_products e where e.prod_cd = s.item_code)) as r;
