-- MES 알림 + 업무요청(2027-01-02 사용자 선택 시안 docs/mockup/mes-alarm.html C). 20270102120000_weather_cache 뒤에 적용. 두 번 실행해도 안전하다.
--  1) 자동 알림(mes_notices): 출고요청·작업지시·발주서 수정/취소·생산 완료·구매요청이 생기면 그 일을 맡는 권한이 있는 계정에게. 한 사람은 뺀다.
--     표에 붙인 트리거가 저장이 끝날 때(커밋 직전) 만든다. 알림을 만들다 오류가 나도 원래 작업은 그대로 저장된다.
--  2) 업무요청(mes_tasks): 누구나 직원 한 사람이나 부서 전체에게. 부서로 보낸 것은 그 부서에서 한 명이 완료하면 끝난다.
--  직원은 표를 직접 읽지 못하고 아래 함수로만 자기 것을 본다.

create table if not exists public.mes_notices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dispatch','work','edit','cancel','restore','done','purchase','task_done')),
  title text not null, body text not null default '',
  order_id uuid references public.orders(id) on delete cascade,
  actor uuid, dkey text not null unique,
  created_at timestamptz not null default now());
create index if not exists mes_notices_at_idx on public.mes_notices(created_at);
create index if not exists mes_notices_order_idx on public.mes_notices(order_id);
create table if not exists public.mes_notice_to (
  notice_id uuid not null references public.mes_notices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz, primary key (user_id, notice_id));
create index if not exists mes_notice_to_notice_idx on public.mes_notice_to(notice_id);
create table if not exists public.mes_tasks (
  id uuid primary key default gen_random_uuid(),
  body text not null check (btrim(body) <> '' and length(body) <= 500),
  due date,
  order_id uuid references public.orders(id) on delete set null, order_no text not null default '', customer text not null default '',
  to_user uuid references auth.users(id) on delete cascade, to_dept text,
  created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
  seen_by uuid, seen_at timestamptz, done_by uuid, done_at timestamptz, cancelled_at timestamptz,
  check ((to_user is null) <> (to_dept is null)));
create index if not exists mes_tasks_user_idx on public.mes_tasks(to_user, created_at desc);
create index if not exists mes_tasks_dept_idx on public.mes_tasks(to_dept, created_at desc);
create index if not exists mes_tasks_by_idx on public.mes_tasks(created_by, created_at desc);
create index if not exists mes_tasks_order_idx on public.mes_tasks(order_id);
alter table public.mes_notices enable row level security;
alter table public.mes_notice_to enable row level security;
alter table public.mes_tasks enable row level security;
revoke all on public.mes_notices, public.mes_notice_to, public.mes_tasks from public, anon, authenticated;

-- 이 권한이 켜진, 사용 중인 계정(has_mes_perm과 같은 기준). 관리자는 모두 받는다.
create or replace function public.mes_users_with(p_perm text) returns uuid[]
    language sql stable security definer set search_path to ''
    as $$ select coalesce(array_agg(p.user_id),'{}') from public.profiles p where p.active and (p.role = 'admin' or p_perm = any(coalesce(p.perms,
      public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))))) $$;
revoke all on function public.mes_users_with(text) from public, anon, authenticated;

create or replace function public.mes_notify(p_kind text, p_title text, p_body text, p_order uuid, p_actor uuid, p_key text, p_to uuid[]) returns void
    language plpgsql security definer set search_path to ''
    as $$
declare v_id uuid;
begin
  if not exists(select from unnest(p_to) u where u is distinct from p_actor) then return; end if;
  insert into public.mes_notices(kind,title,body,order_id,actor,dkey) values (p_kind,left(p_title,200),left(p_body,300),p_order,p_actor,p_key) on conflict (dkey) do nothing returning id into v_id;
  if v_id is null then return; end if;
  insert into public.mes_notice_to(notice_id,user_id) select distinct v_id, u from unnest(p_to) u where u is distinct from p_actor;
  delete from public.mes_notices where created_at < now() - interval '90 days'; -- 오래된 알림만 지움(업무요청은 지우지 않음)
end $$;
revoke all on function public.mes_notify(text,text,text,uuid,uuid,text,uuid[]) from public, anon, authenticated;

create or replace function public.mes_notice_on_change() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
declare
  tx text := pg_current_xact_id()::text; o public.orders; d public.dispatch_requests; v_n integer; v_txt text; v_ch jsonb; v_to uuid[]; v_mine uuid[]; c_ship constant text := '^대신-?(현불|착불)(택배|화물)$';
begin
  if tg_table_name = 'dispatch_requests' then
    -- 바로 출고완료한 기록(direct)과 그사이 취소된 것은 알리지 않음
    select * into d from public.dispatch_requests where id = new.id;
    if not found or d.status <> 'requested' then return null; end if;
    select count(distinct l.order_id) into v_n from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id where i.request_id = d.id;
    select x.* into o from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id join public.orders x on x.id = l.order_id where i.request_id = d.id order by x.order_no limit 1;
    if o.id is null then return null; end if;
    perform public.mes_notify('dispatch','출고요청이 올라왔습니다', concat_ws(' · ', o.order_no||case when v_n > 1 then ' 외 '||(v_n-1)||'건' else '' end, nullif(o.customer,''),
      to_char(d.unload_at at time zone 'Asia/Seoul','FMMM/FMDD')), o.id, d.created_by, 'dispatch:'||d.id, public.mes_users_with('dispatch.handle'));
  elsif tg_table_name = 'mes_production_approvals' then
    select * into o from public.orders where id = new.production_order_id; if not found then return null; end if;
    perform public.mes_notify('work','새 작업지시서가 나왔습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), '납기 '||to_char(o.due_date,'FMMM/FMDD')), o.id, new.approved_by, 'work:'||o.id||':'||tx, public.mes_users_with('work.done'));
  elsif tg_table_name = 'mes_order_edit_history' then
    select * into o from public.orders where id = new.order_id; if not found then return null; end if;
    v_ch := public.mes_order_edit_changes(new.before, new.after); v_n := jsonb_array_length(v_ch); if v_n = 0 then return null; end if; -- 단가만 바뀐 것은 여기 안 나온다
    v_txt := (v_ch->0->>'label')||case when length(v_ch->0->>'before') <= 30 and length(v_ch->0->>'after') <= 30 then ' '||coalesce(nullif(v_ch->0->>'before',''),'빈칸')||' → '||coalesce(nullif(v_ch->0->>'after',''),'빈칸') else '' end||case when v_n > 1 then ' 외 '||(v_n-1)||'곳' else '' end;
    perform public.mes_notify('edit','발주서가 수정됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), v_txt), o.id, new.actor, 'edit:'||new.id,
      public.mes_users_with('work.done') || public.mes_users_with('dispatch.handle'));
  elsif tg_table_name = 'mes_order_cancel_log' then
    select * into o from public.orders where id = new.order_id; if not found then return null; end if;
    perform public.mes_notify(new.action, case new.action when 'cancel' then '발주서가 취소됐습니다' else '발주서 취소가 풀렸습니다' end, concat_ws(' · ', o.order_no, nullif(o.customer,'')), o.id, new.actor, 'cancel:'||new.id,
      public.mes_users_with('work.done') || public.mes_users_with('dispatch.handle') || public.mes_users_with('purchase.order'));
  elsif tg_table_name = 'mes_line_ready' then
    select x.* into o from public.order_lines l join public.orders x on x.id = l.order_id where l.id = new.line_id; if not found then return null; end if;
    if exists(select from public.order_lines l where l.order_id = o.id and regexp_replace(l.item_name,'\s','','g') !~ c_ship and not exists(select from public.mes_line_ready r where r.line_id = l.id)) then return null; end if;
    -- 출고완료가 완료 체크까지 한 것은 알리지 않음
    if exists(select from public.dispatch_requests q join public.dispatch_request_items i on i.request_id = q.id join public.order_lines l on l.id = i.line_id where l.order_id = o.id and q.status = 'dispatched' and q.dispatched_at >= now()) then return null; end if;
    -- 당사 담당자와 이름(직책은 빼고)이 같은 계정이 있으면 그 사람(과 관리자), 없으면 출고요청을 올릴 수 있는 사람 모두
    v_to := public.mes_users_with('dispatch.request');
    select array_agg(p.user_id) into v_mine from public.profiles p where p.user_id = any(v_to) and length(split_part(btrim(p.display_name),' ',1)) >= 2 and starts_with(btrim(coalesce(o.our_contact,'')), split_part(btrim(p.display_name),' ',1));
    if v_mine is not null then v_to := v_mine || array(select p.user_id from public.profiles p where p.active and p.role = 'admin'); end if;
    perform public.mes_notify('done','품목이 모두 완료됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), '출고요청을 올리면 됩니다'), o.id, new.ready_by, 'done:'||o.id||':'||tx, v_to);
  elsif tg_table_name = 'mes_purchase_requests' then
    -- 한 번에 올린 것은 알림 하나로
    select count(*), (array_agg(r.item_name order by r.line_no nulls last, r.item_name))[1] into v_n, v_txt from public.mes_purchase_requests r where r.requested_at = new.requested_at and r.requested_by is not distinct from new.requested_by;
    if v_n = 0 then return null; end if;
    perform public.mes_notify('purchase','구매요청이 올라왔습니다', concat_ws(' · ', nullif(new.order_no,''), v_txt||case when v_n > 1 then ' 외 '||(v_n-1)||'건' else '' end), null, new.requested_by, 'purchase:'||tx, public.mes_users_with('purchase.order'));
  end if;
  return null;
exception when others then
  raise warning 'mes_notice_on_change %: %', tg_table_name, sqlerrm; return null;
end $$;
revoke all on function public.mes_notice_on_change() from public, anon, authenticated;

do $mig$
declare t text;
begin
  foreach t in array array['dispatch_requests','mes_production_approvals','mes_order_edit_history','mes_order_cancel_log','mes_line_ready','mes_purchase_requests'] loop
    execute format('drop trigger if exists mes_notice_on_insert on public.%I', t);
    execute format('create constraint trigger mes_notice_on_insert after insert on public.%I deferrable initially deferred for each row execute function public.mes_notice_on_change()', t);
  end loop;
end $mig$;

-- 내가 받은 업무요청인가(사용 중지 계정은 아님)
create or replace function public.mes_task_mine(p_user uuid, p_dept text) returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select from public.profiles p where p.user_id = (select auth.uid()) and p.active and (p.user_id = p_user or (p_dept is not null and p.dept = p_dept))) $$;
revoke all on function public.mes_task_mine(uuid,text) from public, anon, authenticated;

create or replace function public.mes_task_json(t public.mes_tasks) returns jsonb
    language sql stable security definer set search_path to ''
    as $$ select jsonb_build_object('id',t.id,'body',t.body,'due',t.due,'order_id',t.order_id,'order_no',t.order_no,'customer',t.customer,
      'to',coalesce(t.to_dept,(select display_name from public.profiles where user_id=t.to_user),''),'dept',t.to_dept is not null,
      'by',coalesce((select display_name from public.profiles where user_id=t.created_by),'이름 없음'),'mine',t.created_by is not distinct from (select auth.uid()),'at',t.created_at,
      'seen_at',t.seen_at,'seen_by',(select display_name from public.profiles where user_id=t.seen_by),
      'done_at',t.done_at,'done_by',(select display_name from public.profiles where user_id=t.done_by),'cancelled_at',t.cancelled_at) $$;
revoke all on function public.mes_task_json(public.mes_tasks) from public, anon, authenticated;

-- 종·뜨는 알림: 최근 14일 알림 50개 + 아직 안 끝난 내 업무요청
create or replace function public.get_mes_inbox() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '알림을 볼 권한이 없습니다.'; end if;
  return jsonb_build_object(
    'notices',(select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc, x.id),'[]'::jsonb) from (select n.id,n.kind,n.title,n.body,n.order_id,n.created_at as at,r.read_at is not null as read,
      coalesce((select p.display_name from public.profiles p where p.user_id=n.actor),'') as by from public.mes_notice_to r join public.mes_notices n on n.id=r.notice_id
      where r.user_id=me and n.created_at > now() - interval '14 days' order by n.created_at desc, n.id limit 50) x),
    'tasks',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.due nulls last, t.created_at),'[]'::jsonb) from public.mes_tasks t where t.done_at is null and t.cancelled_at is null and public.mes_task_mine(t.to_user,t.to_dept)));
end $$;

create or replace function public.read_mes_notices(p_ids uuid[]) returns void
    language sql security definer set search_path to ''
    as $$ update public.mes_notice_to set read_at = now() where user_id = (select auth.uid()) and read_at is null and (p_ids is null or notice_id = any(p_ids)) $$;

-- 업무요청 메뉴: 받은 것 / 보낸 것(새것부터 300건)
create or replace function public.list_mes_tasks() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '업무요청을 볼 권한이 없습니다.'; end if;
  return jsonb_build_object(
    'in',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.created_at desc),'[]'::jsonb) from (select * from public.mes_tasks x where x.cancelled_at is null and public.mes_task_mine(x.to_user,x.to_dept) order by x.created_at desc limit 300) t),
    'out',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.created_at desc),'[]'::jsonb) from (select * from public.mes_tasks x where x.created_by = auth.uid() order by x.created_at desc limit 300) t));
end $$;

create or replace function public.list_mes_task_targets() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  return jsonb_build_object(
    'depts',(select coalesce(jsonb_agg(d.dept order by d.dept),'[]'::jsonb) from (select distinct dept from public.profiles where active and coalesce(dept,'') <> '' and user_id <> auth.uid()) d),
    'users',(select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.display_name,'dept',coalesce(p.dept,'')) order by p.dept nulls last, p.display_name),'[]'::jsonb) from public.profiles p where p.active and p.user_id <> auth.uid()));
end $$;

create or replace function public.create_mes_tasks(p_users uuid[], p_depts text[], p_body text, p_due date, p_order_id uuid) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_n integer; v_m integer;
begin
  if not public.can_read() then raise exception '업무요청을 보낼 권한이 없습니다.'; end if;
  if btrim(coalesce(p_body,'')) = '' then raise exception '할 일을 적어 주세요.'; end if;
  if length(p_body) > 500 then raise exception '할 일은 500자까지 적을 수 있습니다.'; end if;
  if p_order_id is not null then select * into o from public.orders where id = p_order_id; if not found then raise exception '발주서를 찾을 수 없습니다.'; end if; end if;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_user,created_by)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),p.user_id,auth.uid() from public.profiles p where p.active and p.user_id = any(coalesce(p_users,'{}'));
  get diagnostics v_n = row_count;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_dept,created_by)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),d.dept,auth.uid() from (select distinct dept from public.profiles where active and dept <> '' and dept = any(coalesce(p_depts,'{}'))) d;
  get diagnostics v_m = row_count;
  if v_n + v_m = 0 then raise exception '받는 사람을 골라 주세요.'; end if;
  return v_n + v_m;
end $$;

-- seen 확인 / done 완료 / undo 완료 취소(받은 사람), cancel 요청 취소(보낸 사람·관리자)
create or replace function public.set_mes_task(p_id uuid, p_action text) returns void
    language plpgsql security definer set search_path to ''
    as $$
declare t public.mes_tasks; me uuid := auth.uid();
begin
  select * into t from public.mes_tasks where id = p_id for update;
  if not found or not public.can_read() then raise exception '업무요청을 찾을 수 없습니다.'; end if;
  if p_action = 'cancel' then
    if t.created_by is distinct from me and not public.is_admin() then raise exception '보낸 사람만 취소할 수 있습니다.'; end if;
    if t.done_at is not null then raise exception '이미 완료된 업무요청입니다.'; end if;
    update public.mes_tasks set cancelled_at = coalesce(cancelled_at, now()) where id = p_id; return;
  end if;
  if not public.mes_task_mine(t.to_user,t.to_dept) then raise exception '받은 사람만 처리할 수 있습니다.'; end if;
  if t.cancelled_at is not null then raise exception '보낸 사람이 취소한 업무요청입니다.'; end if;
  if p_action = 'seen' then update public.mes_tasks set seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, me) where id = p_id;
  elsif p_action = 'done' then
    if t.done_at is not null then return; end if;
    update public.mes_tasks set done_at = now(), done_by = me, seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, me) where id = p_id;
    if t.created_by is not null then perform public.mes_notify('task_done','업무요청을 완료했습니다', concat_ws(' · ', nullif(t.order_no,''), left(t.body,80)), t.order_id, me, 'task:'||p_id||':'||pg_current_xact_id()::text, array[t.created_by]); end if;
  elsif p_action = 'undo' then update public.mes_tasks set done_at = null, done_by = null where id = p_id;
  else raise exception '알 수 없는 처리입니다.'; end if;
end $$;

do $mig$
declare f text;
begin
  foreach f in array array['get_mes_inbox()','read_mes_notices(uuid[])','list_mes_tasks()','list_mes_task_targets()','create_mes_tasks(uuid[],text[],text,date,uuid)','set_mes_task(uuid,text)'] loop
    execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
  end loop;
end $mig$;
notify pgrst, 'reload schema';
