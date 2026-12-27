-- 사용자계정 관리(2026-12-27, 시안 docs/mockup/user-accounts.html A)
--  1) 직원마다 권한을 켜고 끔(profiles.perms). 새 계정은 role = 'staff'이고 켜 준 권한만 된다.
--  2) 기존 계정(perms가 비어 있음)은 지금 직책(admin/sales/production/worker + 출하 담당)대로 그대로 된다.
--  3) 관리자가 화면에서 계정 만들기·권한 바꾸기·비밀번호 새로 정하기·사용 중지. 바뀐 기록을 남긴다.
--  이카운트 전송 함수와 공정 설정은 관리자 전용 그대로 둔다(건드리지 않음). 두 번 실행해도 안전하다.

alter table public.profiles add column if not exists perms text[];
alter table public.profiles add column if not exists dept text;
alter table public.profiles add column if not exists active boolean not null default true;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role = any (array['admin','sales','production','worker','staff']));
alter table public.profiles drop constraint if exists profiles_staff_perms_check;
alter table public.profiles add constraint profiles_staff_perms_check check (role <> 'staff' or perms is not null);

create table if not exists public.mes_account_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('create','edit','password','stop','start')),
  detail jsonb not null default '[]'::jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists mes_account_changes_user_idx on public.mes_account_changes(user_id, changed_at desc);
alter table public.mes_account_changes enable row level security;
revoke all on public.mes_account_changes from public, anon, authenticated;

-- 권한 이름 전체(src/perms.ts와 같아야 함)
create or replace function public.mes_perm_codes() returns text[]
    language sql immutable
    set search_path to ''
    as $$ select array[
  'order.view','order.price','order.create','order.edit','order.instruct',
  'work.view','work.done','work.print',
  'dispatch.view','dispatch.request','dispatch.handle','dispatch.invoice','dispatch.stats',
  'finish.view','finish.move',
  'purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats',
  'stock.view','stock.move','stock.items',
  'dash.view','cal.view','admin.delete'] $$;

-- 예전 직책 계정의 권한(perms가 비어 있을 때)
create or replace function public.mes_role_perms(p_role text, p_handler boolean) returns text[]
    language sql immutable
    set search_path to ''
    as $$
  select case p_role
    when 'admin' then public.mes_perm_codes()
    when 'sales' then array['order.view','order.price','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.request','dispatch.invoice','dispatch.stats','finish.view','purchase.view','purchase.request','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'production' then array['order.view','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.invoice','dispatch.stats','finish.view','finish.move','purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'worker' then array['order.view','work.view','work.print','dispatch.view','dispatch.invoice','finish.view','dash.view','cal.view']
    else '{}'::text[] end
  || case when p_handler and p_role in ('sales','production','worker') then array['work.done','dispatch.handle','finish.move'] else '{}'::text[] end
$$;

create or replace function public.has_mes_perm(p_perm text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.active
      and (p.role = 'admin' or p_perm = any(coalesce(p.perms,
        public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))))))
$$;

-- 지금 있는 공용 검사 함수를 새 권한으로 연결(사용 중지된 계정은 모두 막힘)
create or replace function public.is_admin() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'admin' and active) $$;
create or replace function public.can_read() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and active) $$;
create or replace function public.can_read_prices() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.price') $$;
-- 발주서·작업지시 읽기. 예전 작업자 계정은 지금처럼 안 됨
create or replace function public.can_plan_work() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.view') and not exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'worker' and perms is null) $$;
create or replace function public.can_manage_finish() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('finish.move') $$;
create or replace function public.can_manage_purchase() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('purchase.order') $$;
create or replace function public.can_handle_dispatch() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.handle') $$;
create or replace function public.can_note_dispatch() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.handle') or public.has_mes_perm('dispatch.request') $$;
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and active and (role in ('admin','production') or (role = 'worker' and stage = s))) $$;

-- 주문서 입력(단가를 적는 화면): 발주서 등록 + 금액 보기
create or replace function public.can_sales_order() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.create') and public.has_mes_perm('order.price') $$;
-- 도면·사진 올리기·지우기: 발주서 등록이나 수정. 예전 생산관리 계정은 지금처럼 안 됨
create or replace function public.can_attach_order() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')) and not exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'production' and perms is null) $$;

-- 함수 안의 권한 검사 줄만 바꾼다. 바꿀 줄이 없으면 멈춘다(전체 취소).
do $mig$
declare
  m record; v_oid oid; v_def text; v_new text; v_n integer;
  c_plan constant text := 'public\.can_plan_work\(\)';
  c_buy constant text := 'public\.can_manage_purchase\(\)';
  c_ship constant text := 'v_role IS NULL OR v_role NOT IN \(''admin'',''sales''\)';
  c_role constant text := 'not exists\s*\(select( 1)? from public\.profiles where user_id\s*=\s*(auth\.uid\(\)|actor) and role in \(''admin'',\s*''sales''\)\)';
  c_ready constant text := '\(public\.is_admin\(\) or exists\(select 1 from public\.dispatch_handlers h where h\.user_id = actor\)\)';
begin
  for m in select * from (values
    ('cancel_mes_orders', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('restore_mes_orders', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('edit_mes_order', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('set_mes_orders_draft', c_plan, '(public.has_mes_perm(''order.edit'') or public.has_mes_perm(''order.create''))'),
    ('import_ecount_sales_order', c_plan, 'public.has_mes_perm(''order.create'')'),
    ('instruct_mes_work_order', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('save_mes_work_plan', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('send_mes_orders_to_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('return_mes_orders_to_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('remove_mes_work_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('restore_mes_work_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('create_mes_purchase_requests', c_plan, 'public.has_mes_perm(''purchase.request'')'),
    ('create_mes_stock_purchase_requests', c_plan, 'public.has_mes_perm(''purchase.request'')'),
    ('record_mes_stock_move', c_plan, 'public.has_mes_perm(''stock.move'')'),
    ('skip_mes_stock_cancel_candidate', c_plan, 'public.has_mes_perm(''stock.move'')'),
    ('save_mes_stock_item', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('set_mes_stock_product', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('set_mes_stock_products', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('save_mes_purchase_vendor', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('delete_mes_purchase_vendor', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('set_mes_purchase_vendor_active', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('admin_delete_mes_orders', 'public\.is_admin\(\)', 'public.has_mes_perm(''admin.delete'')'),
    ('admin_delete_dispatch_requests', 'public\.is_admin\(\)', 'public.has_mes_perm(''admin.delete'')'),
    ('add_to_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('create_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('bulk_set_order_shipment_status', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('manage_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('manage_dispatch_request', 'v_role IS DISTINCT FROM ''admin''', 'NOT public.has_mes_perm(''admin.delete'')'),
    ('process_dispatch_request', 'v_role IS DISTINCT FROM ''admin'' AND NOT EXISTS\s*\(SELECT 1 FROM public\.dispatch_handlers WHERE user_id=v_uid\)', 'NOT public.has_mes_perm(''dispatch.handle'')'),
    ('edit_mes_dispatch_request', c_role, 'not public.has_mes_perm(''dispatch.request'')'),
    ('set_mes_line_ready', c_ready, 'public.has_mes_perm(''work.done'')'),
    ('set_mes_lines_ready', c_ready, 'public.has_mes_perm(''work.done'')'),
    ('request_mes_project', c_role, 'not public.can_sales_order()'),
    ('get_mes_project_request', c_role, 'not public.can_sales_order()'),
    ('save_mes_sales_order', c_role, 'not public.can_sales_order()'),
    ('request_mes_order_deletion', c_role, 'not public.can_sales_order()')
  ) as t(fn, old, new) loop
    select count(*), min(p.oid::bigint)::oid into v_n, v_oid from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = m.fn;
    if v_n <> 1 then raise exception '권한을 바꿀 함수가 1개가 아닙니다: % (%개)', m.fn, v_n; end if;
    v_def := pg_catalog.pg_get_functiondef(v_oid);
    if pg_catalog.regexp_replace(v_def, m.old, '', 'g') = v_def then
      if position(m.new in v_def) > 0 then continue; end if; -- 이미 바뀜
      raise exception '권한 검사 줄을 찾지 못했습니다: %', m.fn;
    end if;
    v_new := pg_catalog.regexp_replace(v_def, m.old, m.new, 'g');
    execute v_new;
  end loop;
end
$mig$;

-- 표 읽기·쓰기 규칙
drop policy if exists line_prices_sales_insert on public.line_prices;
create policy line_prices_sales_insert on public.line_prices for insert to authenticated
  with check (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')));
drop policy if exists line_prices_sales_update on public.line_prices;
create policy line_prices_sales_update on public.line_prices for update to authenticated
  using (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')))
  with check (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')));
drop policy if exists sales_read on public.mes_sales_orders;
create policy sales_read on public.mes_sales_orders for select to authenticated using (public.has_mes_perm('order.view') and public.has_mes_perm('order.price'));
drop policy if exists master_read on public.ecount_order_master;
create policy master_read on public.ecount_order_master for select to authenticated using (public.can_sales_order());
drop policy if exists mes_order_delete_read on public.mes_order_delete_requests;
create policy mes_order_delete_read on public.mes_order_delete_requests for select to authenticated using (public.can_sales_order());
drop policy if exists mes_production_approval_read on public.mes_production_approvals;
create policy mes_production_approval_read on public.mes_production_approvals for select to authenticated using (public.has_mes_perm('order.view') and public.has_mes_perm('order.price'));
drop policy if exists "mes attachments insert" on public.order_attachments;
create policy "mes attachments insert" on public.order_attachments for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and public.can_attach_order());
drop policy if exists "mes attachments delete" on public.order_attachments;
create policy "mes attachments delete" on public.order_attachments for delete to authenticated
  using (public.can_attach_order());
drop policy if exists "mes attachment objects insert" on storage.objects;
create policy "mes attachment objects insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'mes-attachments' and public.can_attach_order());
drop policy if exists "mes attachment objects delete" on storage.objects;
create policy "mes attachment objects delete" on storage.objects for delete to authenticated
  using (bucket_id = 'mes-attachments' and public.can_attach_order()
    and exists(select 1 from public.order_attachments a where a.storage_path = objects.name and a.order_id::text = split_part(objects.name, '/', 1)));

-- 계정 관리(관리자만)
create or replace function public.list_mes_accounts() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 볼 권한이 없습니다(관리자만).'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'name', p.display_name, 'role', p.role, 'dept', p.dept, 'active', p.active, 'login', u.email,
      'custom', p.perms is not null, 'last_sign_in_at', u.last_sign_in_at, 'created_at', p.created_at,
      'perms', case when p.role = 'admin' then public.mes_perm_codes() else coalesce(p.perms, public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))) end)
      order by (p.role <> 'admin'), p.created_at, p.display_name)
    from public.profiles p join auth.users u on u.id = p.user_id), '[]'::jsonb);
end $$;

create or replace function public.list_mes_account_changes(p_user uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정 기록을 볼 권한이 없습니다(관리자만).'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'detail', c.detail, 'at', c.changed_at, 'by', b.display_name) order by c.changed_at desc)
    from (select * from public.mes_account_changes where user_id = p_user order by changed_at desc limit 50) c
    left join public.profiles b on b.user_id = c.changed_by), '[]'::jsonb);
end $$;

create or replace function public.create_mes_account(p_login text, p_password text, p_name text, p_dept text, p_perms text[]) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  v_id uuid := gen_random_uuid(); v_login text := lower(btrim(coalesce(p_login, ''))); v_name text := btrim(coalesce(p_name, '')); v_email text;
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 만들 권한이 없습니다(관리자만).'; end if;
  if v_name = '' or length(v_name) > 40 then raise exception '이름을 1~40자로 적어 주세요.'; end if;
  if v_login ~ '^[a-z0-9][a-z0-9._-]{1,30}$' then v_email := v_login || '@mes.local';
  elsif v_login ~ '^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then v_email := v_login;
  else raise exception '로그인 아이디는 영어 소문자·숫자 2자 이상으로 적어 주세요.'; end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then raise exception '비밀번호는 8자 이상으로 정해 주세요.'; end if;
  if p_perms is null or not p_perms <@ public.mes_perm_codes() then raise exception '알 수 없는 권한이 들어 있습니다.'; end if;
  if exists(select 1 from auth.users where lower(email) = v_email) then raise exception '이미 있는 로그인 아이디입니다: %', v_login; end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, 'email', jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), now(), now(), now());
  insert into public.profiles(user_id, display_name, role, dept, perms) values (v_id, v_name, 'staff', nullif(btrim(coalesce(p_dept, '')), ''), (select coalesce(array_agg(distinct x), '{}') from unnest(p_perms) x));
  insert into public.mes_account_changes(user_id, kind, detail, changed_by) values (v_id, 'create', '[]', auth.uid());
  return v_id;
end $$;

-- 이름·부서·권한 바꾸기. 예전 직책 계정도 저장하면 권한을 하나씩 켜는 계정(staff)으로 바뀐다. 관리자 계정은 이름만.
create or replace function public.save_mes_account(p_user uuid, p_name text, p_dept text, p_perms text[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r public.profiles%rowtype; v_name text := btrim(coalesce(p_name, '')); v_dept text := nullif(btrim(coalesce(p_dept, '')), ''); v_old text[]; v_new text[]; v_log jsonb := '[]';
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 바꿀 권한이 없습니다(관리자만).'; end if;
  if v_name = '' or length(v_name) > 40 then raise exception '이름을 1~40자로 적어 주세요.'; end if;
  if p_perms is null or not p_perms <@ public.mes_perm_codes() then raise exception '알 수 없는 권한이 들어 있습니다.'; end if;
  select * into r from public.profiles where user_id = p_user for update;
  if not found then raise exception '계정을 찾을 수 없습니다.'; end if;
  if r.display_name is distinct from v_name then v_log := v_log || jsonb_build_object('field', '이름', 'from', r.display_name, 'to', v_name); end if;
  if r.role = 'admin' then
    update public.profiles set display_name = v_name where user_id = p_user;
  else
    v_old := coalesce(r.perms, public.mes_role_perms(r.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p_user)));
    select coalesce(array_agg(distinct x), '{}') into v_new from unnest(p_perms) x;
    if r.dept is distinct from v_dept then v_log := v_log || jsonb_build_object('field', '부서', 'from', r.dept, 'to', v_dept); end if;
    v_log := v_log || coalesce((select jsonb_agg(jsonb_build_object('perm', x, 'on', x = any(v_new)) order by array_position(public.mes_perm_codes(), x))
      from unnest(public.mes_perm_codes()) x where (x = any(v_new)) is distinct from (x = any(v_old))), '[]'::jsonb);
    update public.profiles set display_name = v_name, dept = v_dept, role = 'staff', perms = v_new where user_id = p_user;
  end if;
  if jsonb_array_length(v_log) > 0 then insert into public.mes_account_changes(user_id, kind, detail, changed_by) values (p_user, 'edit', v_log, auth.uid()); end if;
  return v_log;
end $$;

create or replace function public.set_mes_account_password(p_user uuid, p_password text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '비밀번호를 바꿀 권한이 없습니다(관리자만).'; end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then raise exception '비밀번호는 8자 이상으로 정해 주세요.'; end if;
  if not exists(select 1 from public.profiles where user_id = p_user) then raise exception '계정을 찾을 수 없습니다.'; end if;
  if p_user <> auth.uid() and exists(select 1 from public.profiles where user_id = p_user and role = 'admin') then raise exception '다른 관리자의 비밀번호는 바꿀 수 없습니다.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = p_user;
  if p_user <> auth.uid() then delete from auth.sessions where user_id = p_user; end if;
  insert into public.mes_account_changes(user_id, kind, changed_by) values (p_user, 'password', auth.uid());
end $$;

-- 사용 중지: 로그인 막기 + 지금 접속도 끊기. 기록은 남긴다. 관리자 계정은 중지할 수 없다.
create or replace function public.set_mes_accounts_active(p_users uuid[], p_active boolean) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_ids uuid[];
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 바꿀 권한이 없습니다(관리자만).'; end if;
  if p_active is null or coalesce(cardinality(p_users), 0) not between 1 and 200 then raise exception '계정을 골라 주세요.'; end if;
  if exists(select 1 from public.profiles where user_id = any(p_users) and role = 'admin') then raise exception '관리자 계정은 사용 중지할 수 없습니다.'; end if;
  with u as (update public.profiles set active = p_active where user_id = any(p_users) and active is distinct from p_active returning user_id)
    select coalesce(array_agg(user_id), '{}') into v_ids from u;
  update auth.users set banned_until = case when p_active then null else '2999-12-31'::timestamptz end, updated_at = now() where id = any(v_ids);
  if not p_active then delete from auth.sessions where user_id = any(v_ids); end if;
  insert into public.mes_account_changes(user_id, kind, changed_by) select x, case when p_active then 'start' else 'stop' end, auth.uid() from unnest(v_ids) x;
  return cardinality(v_ids);
end $$;

revoke all on function public.mes_perm_codes(), public.mes_role_perms(text, boolean), public.has_mes_perm(text), public.can_sales_order(), public.can_attach_order(), public.list_mes_accounts(), public.list_mes_account_changes(uuid),
  public.create_mes_account(text, text, text, text, text[]), public.save_mes_account(uuid, text, text, text[]), public.set_mes_account_password(uuid, text), public.set_mes_accounts_active(uuid[], boolean) from public, anon;
grant execute on function public.mes_perm_codes(), public.mes_role_perms(text, boolean), public.has_mes_perm(text), public.can_sales_order(), public.can_attach_order(), public.list_mes_accounts(), public.list_mes_account_changes(uuid),
  public.create_mes_account(text, text, text, text, text[]), public.save_mes_account(uuid, text, text, text[]), public.set_mes_account_password(uuid, text), public.set_mes_accounts_active(uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';
