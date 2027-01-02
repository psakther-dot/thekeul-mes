-- 휴대폰·PC 푸시 알림(2027-01-03, TK MES 앱 2단계. 시안 docs/mockup/pwa-app.html 5). 20270102150000_alarm_tasks 뒤에 적용. 두 번 실행해도 안전하다.
--  흐름: 알림(mes_notice_to)·업무요청(mes_tasks)이 생김 → 기기마다 보낼 것(mes_push_jobs) → 서버 함수 mes-push를 깨움 → 기기로 보냄. 못 보낸 것은 1분마다 다시(4번까지).
--  발송 비밀키(VAPID)는 서버 함수가 처음 한 번 스스로 만들어 mes_push_config에 둔다. 직원 계정은 이 표를 읽지 못한다.
--  푸시에서 오류가 나도 원래 저장은 그대로 된다. 단가·금액은 넣지 않는다.
--  설치 뒤 할 일: 서버 함수 mes-push 배포(JWT 확인 켠 채로) → 대시보드 함수 화면의 [Test]로 한 번 부르기({"ok":true}).
--  되돌리기: select cron.unschedule('mes-push-tick'); drop trigger mes_push_notice on public.mes_notice_to; drop trigger mes_push_task on public.mes_tasks;
create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table public.mes_notices drop constraint if exists mes_notices_kind_check;
alter table public.mes_notices add constraint mes_notices_kind_check check (kind in ('dispatch','work','edit','cancel','restore','done','purchase','task_done','shipped','system'));
alter table public.mes_tasks add column if not exists urgent boolean not null default false;

create table if not exists public.mes_push_config (
  one boolean primary key default true check (one), url text, public_key text, private_key jsonb, anon text,
  secret text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
insert into public.mes_push_config(one) values (true) on conflict do nothing;
create table if not exists public.mes_push_devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique, p256dh text not null, auth text not null, name text not null default '', created_at timestamptz not null default now(), last_ok timestamptz);
create index if not exists mes_push_devices_user_idx on public.mes_push_devices(user_id);
create table if not exists public.mes_push_settings (user_id uuid primary key references auth.users(id) on delete cascade, off text[] not null default '{}', brief boolean not null default false);
create table if not exists public.mes_push_jobs (
  id bigint generated always as identity primary key, device_id uuid not null references public.mes_push_devices(id) on delete cascade,
  kind text not null, title text not null, body text not null default '', target jsonb not null default '{}',
  created_at timestamptz not null default now(), claimed_at timestamptz, sent_at timestamptz, tries integer not null default 0, error text);
create index if not exists mes_push_jobs_wait_idx on public.mes_push_jobs(created_at) where sent_at is null;
create index if not exists mes_push_jobs_device_idx on public.mes_push_jobs(device_id);
alter table public.mes_push_config enable row level security;
alter table public.mes_push_devices enable row level security;
alter table public.mes_push_settings enable row level security;
alter table public.mes_push_jobs enable row level security;
revoke all on public.mes_push_config, public.mes_push_devices, public.mes_push_settings, public.mes_push_jobs from public, anon, authenticated;

-- 설정에서 켜고 끄는 묶음
create or replace function public.mes_push_group(p_kind text) returns text language sql immutable set search_path to ''
    as $$ select case when p_kind in ('cancel','restore') then 'edit' when p_kind = 'task_done' then 'task' else p_kind end $$;

create or replace function public.mes_push_poke() returns void language plpgsql security definer set search_path to ''
    as $$
declare c public.mes_push_config;
begin
  select * into c from public.mes_push_config;
  if c.url is null or c.private_key is null or c.anon is null then return; end if;
  perform net.http_post(url := c.url, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type','application/json','x-mes-push',c.secret,'Authorization','Bearer '||c.anon), timeout_milliseconds := 20000);
end $$;

create or replace function public.mes_push_add(p_users uuid[], p_kind text, p_title text, p_body text, p_target jsonb) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  insert into public.mes_push_jobs(device_id,kind,title,body,target)
    select d.id, p_kind, case when s.brief and p_kind in ('task','urgent') then case p_kind when 'urgent' then '🔴 긴급 생산 요청' else '업무요청이 왔습니다' end else p_title end,
           case when s.brief then '눌러서 확인하세요' else p_body end, p_target
      from public.mes_push_devices d join public.profiles p on p.user_id = d.user_id and p.active left join public.mes_push_settings s on s.user_id = d.user_id
     where d.user_id = any(p_users) and not public.mes_push_group(p_kind) = any(coalesce(s.off,'{}'));
  if found then perform public.mes_push_poke(); end if;
end $$;

create or replace function public.mes_push_on_notice() returns trigger language plpgsql security definer set search_path to ''
    as $$
declare r record;
begin
  for r in select n.id, n.kind, n.title, n.body, n.order_id, array_agg(a.user_id) u from added a join public.mes_notices n on n.id = a.notice_id group by n.id loop
    perform public.mes_push_add(r.u, r.kind, r.title, r.body, jsonb_build_object('kind',r.kind,'order_id',r.order_id,'notice',r.id));
  end loop;
  return null;
exception when others then raise warning 'mes_push_on_notice: %', sqlerrm; return null;
end $$;
create or replace function public.mes_push_on_task() returns trigger language plpgsql security definer set search_path to ''
    as $$
begin
  perform public.mes_push_add(
    array(select p.user_id from public.profiles p where p.active and (p.user_id = new.to_user or (new.to_dept is not null and p.dept = new.to_dept and p.user_id is distinct from new.created_by))),
    case when new.urgent then 'urgent' else 'task' end,
    case when new.urgent then '🔴 긴급 생산 요청' else '업무요청' end||coalesce(' · '||(select nullif(display_name,'') from public.profiles where user_id = new.created_by),''),
    concat_ws(' · ', nullif(new.order_no,''), nullif(new.customer,''), left(new.body,120), to_char(new.due,'FMMM/FMDD"까지"')), jsonb_build_object('kind','task','order_id',new.order_id));
  return null;
exception when others then raise warning 'mes_push_on_task: %', sqlerrm; return null;
end $$;
drop trigger if exists mes_push_notice on public.mes_notice_to;
create trigger mes_push_notice after insert on public.mes_notice_to referencing new table as added for each statement execute function public.mes_push_on_notice();
drop trigger if exists mes_push_task on public.mes_tasks;
create trigger mes_push_task after insert on public.mes_tasks for each row execute function public.mes_push_on_task();

-- 이름(직책 빼고)이 발주서 당사 담당자와 같은 계정. 20270102150000의 생산 완료 알림과 같은 기준
create or replace function public.mes_is_contact(p_name text, p_contact text) returns boolean language sql immutable set search_path to ''
    as $$ select length(split_part(btrim(coalesce(p_name,'')),' ',1)) >= 2 and starts_with(btrim(coalesce(p_contact,'')), split_part(btrim(p_name),' ',1)) $$;

-- 출하 완료: 당사 담당자에게(같은 이름 계정이 없으면 출고요청을 올릴 수 있는 사람 모두)
create or replace function public.mes_notice_on_shipped() returns trigger language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_to uuid[]; v_mine uuid[];
begin
  v_to := public.mes_users_with('dispatch.request');
  for o in select distinct x.* from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id join public.orders x on x.id = l.order_id where i.request_id = new.id limit 20 loop
    select array_agg(p.user_id) into v_mine from public.profiles p where p.user_id = any(v_to) and public.mes_is_contact(p.display_name, o.our_contact);
    perform public.mes_notify('shipped','출하가 완료됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,'')), o.id, new.dispatched_by, 'shipped:'||new.id||':'||o.id||':'||pg_current_xact_id()::text, coalesce(v_mine, v_to));
  end loop;
  return null;
exception when others then raise warning 'mes_notice_on_shipped: %', sqlerrm; return null;
end $$;
drop trigger if exists mes_notice_on_shipped on public.dispatch_requests;
create trigger mes_notice_on_shipped after update of status on public.dispatch_requests for each row when (new.status = 'dispatched' and old.status is distinct from 'dispatched') execute function public.mes_notice_on_shipped();

-- 1분마다: 못 보낸 것 다시 깨우기, 오래된 기록 지우기, 계속 실패하면 관리자에게
create or replace function public.mes_push_tick() returns void language plpgsql security definer set search_path to ''
    as $$
declare v_bad integer;
begin
  if exists(select from public.mes_push_jobs where sent_at is null and tries < 4 and created_at > now() - interval '6 hours' and coalesce(claimed_at,created_at) < now() - interval '50 seconds') then perform public.mes_push_poke(); end if;
  select count(*) into v_bad from public.mes_push_jobs where sent_at is null and created_at > now() - interval '1 hour' and (tries >= 4 or created_at < now() - interval '10 minutes');
  if v_bad >= 3 then perform public.mes_notify('system','알림 발송에 문제가 있습니다','최근 1시간 동안 휴대폰 알림 '||v_bad||'건을 보내지 못했습니다',null,null,'system:push:'||(now() at time zone 'Asia/Seoul')::date,
    array(select user_id from public.profiles where active and role = 'admin')); end if;
  delete from public.mes_push_jobs where created_at < now() - interval '7 days';
end $$;

-- 화면에서 부르는 것 ------------------------------------------------------------
create or replace function public.get_mes_push(p_endpoint text) returns jsonb language plpgsql stable security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  return jsonb_build_object('key',(select public_key from public.mes_push_config),
    'on',exists(select from public.mes_push_devices where user_id = me and endpoint = p_endpoint),
    'brief',coalesce((select brief from public.mes_push_settings where user_id = me),false),
    'off',coalesce((select to_jsonb(off) from public.mes_push_settings where user_id = me),'[]'::jsonb),
    'kinds',(select jsonb_agg(k order by n) from (values (1,'work',public.has_mes_perm('work.done')),(2,'urgent',true),(3,'edit',public.has_mes_perm('work.done') or public.has_mes_perm('dispatch.handle') or public.has_mes_perm('purchase.order')),
      (4,'done',public.has_mes_perm('dispatch.request')),(5,'dispatch',public.has_mes_perm('dispatch.handle')),(6,'shipped',public.has_mes_perm('dispatch.request')),
      (8,'purchase',public.has_mes_perm('purchase.order')),(9,'task',true),(10,'system',public.is_admin())) v(n,k,ok) where ok));
end $$;

create or replace function public.save_mes_push_device(p_endpoint text, p_p256dh text, p_auth text, p_name text) returns void language plpgsql security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  -- 브라우저 회사의 알림 서버 주소만 받는다
  if length(p_endpoint) > 1000 or p_endpoint !~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then raise exception '이 브라우저의 알림은 지원하지 않습니다.'; end if;
  if p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then raise exception '알림 정보를 확인하지 못했습니다.'; end if;
  insert into public.mes_push_devices(user_id,endpoint,p256dh,auth,name) values (me,p_endpoint,p_p256dh,p_auth,left(coalesce(p_name,''),60))
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, name = excluded.name;
  delete from public.mes_push_devices where id in (select id from public.mes_push_devices where user_id = me order by coalesce(last_ok,created_at) desc offset 10);
end $$;
create or replace function public.drop_mes_push_device(p_endpoint text) returns void language sql security definer set search_path to ''
    as $$ delete from public.mes_push_devices where user_id = (select auth.uid()) and endpoint = p_endpoint $$;
create or replace function public.save_mes_push_setting(p_off text[], p_brief boolean) returns void language plpgsql security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  insert into public.mes_push_settings(user_id,off,brief) values (auth.uid(),array(select distinct x from unnest(p_off) x where x in ('work','urgent','edit','done','dispatch','shipped','purchase','task','system')),coalesce(p_brief,false))
    on conflict (user_id) do update set off = excluded.off, brief = excluded.brief;
end $$;
create or replace function public.test_mes_push(p_endpoint text) returns void language plpgsql security definer set search_path to ''
    as $$
declare v_id uuid;
begin
  select id into v_id from public.mes_push_devices where user_id = auth.uid() and endpoint = p_endpoint;
  if v_id is null or not public.can_read() then raise exception '이 기기는 알림 받기가 꺼져 있습니다.'; end if;
  if exists(select from public.mes_push_jobs where device_id = v_id and kind = 'test' and created_at > now() - interval '5 seconds') then raise exception '잠시 뒤 다시 눌러 주세요.'; end if;
  insert into public.mes_push_jobs(device_id,kind,title,body,target) values (v_id,'test','TK MES 시험 알림','이 기기로 알림이 잘 옵니다.','{"kind":"test"}');
  perform public.mes_push_poke();
end $$;

-- 서버 함수(mes-push)만 부르는 것 ------------------------------------------------
create or replace function public.mes_push_setup(p_url text, p_public text, p_private jsonb, p_anon text) returns void language sql security definer set search_path to ''
    as $$ update public.mes_push_config set url = p_url, public_key = p_public, private_key = p_private, anon = p_anon where private_key is null $$;
create or replace function public.mes_push_get_config() returns jsonb language sql stable security definer set search_path to ''
    as $$ select to_jsonb(c) from public.mes_push_config c $$;
create or replace function public.claim_mes_push() returns jsonb language sql security definer set search_path to ''
    as $$
  with w as (select j.id from public.mes_push_jobs j where j.sent_at is null and j.tries < 4 and j.created_at > now() - interval '6 hours' and (j.claimed_at is null or j.claimed_at < now() - interval '50 seconds') order by j.id limit 50 for update skip locked),
       c as (update public.mes_push_jobs j set claimed_at = now(), tries = j.tries + 1 from w where j.id = w.id returning j.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'title',c.title,'body',c.body,'target',c.target,'endpoint',d.endpoint,'p256dh',d.p256dh,'auth',d.auth)),'[]'::jsonb)
    from c join public.mes_push_devices d on d.id = c.device_id join public.profiles p on p.user_id = d.user_id and p.active $$;
create or replace function public.finish_mes_push(p_results jsonb) returns void language plpgsql security definer set search_path to ''
    as $$
declare r record;
begin
  for r in select * from jsonb_to_recordset(p_results) as x(id bigint, ok boolean, gone boolean, error text) loop
    if r.gone then delete from public.mes_push_devices d using public.mes_push_jobs j where j.id = r.id and d.id = j.device_id;
    elsif r.ok then update public.mes_push_jobs set sent_at = now(), error = null where id = r.id; update public.mes_push_devices d set last_ok = now() from public.mes_push_jobs j where j.id = r.id and d.id = j.device_id;
    else update public.mes_push_jobs set error = left(r.error,200) where id = r.id; end if;
  end loop;
end $$;

-- 업무요청에 [긴급] 추가(나머지는 20270102150000 그대로)
create or replace function public.mes_task_json(t public.mes_tasks) returns jsonb
    language sql stable security definer set search_path to ''
    as $$ select jsonb_build_object('id',t.id,'body',t.body,'due',t.due,'urgent',t.urgent,'order_id',t.order_id,'order_no',t.order_no,'customer',t.customer,
      'to',coalesce(t.to_dept,(select display_name from public.profiles where user_id=t.to_user),''),'dept',t.to_dept is not null,
      'by',coalesce((select display_name from public.profiles where user_id=t.created_by),'이름 없음'),'mine',t.created_by is not distinct from (select auth.uid()),'at',t.created_at,
      'seen_at',t.seen_at,'seen_by',(select display_name from public.profiles where user_id=t.seen_by),
      'done_at',t.done_at,'done_by',(select display_name from public.profiles where user_id=t.done_by),'cancelled_at',t.cancelled_at) $$;
drop function if exists public.create_mes_tasks(uuid[],text[],text,date,uuid);
create or replace function public.create_mes_tasks(p_users uuid[], p_depts text[], p_body text, p_due date, p_order_id uuid, p_urgent boolean default false) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_n integer; v_m integer;
begin
  if not public.can_read() then raise exception '업무요청을 보낼 권한이 없습니다.'; end if;
  if btrim(coalesce(p_body,'')) = '' then raise exception '할 일을 적어 주세요.'; end if;
  if length(p_body) > 500 then raise exception '할 일은 500자까지 적을 수 있습니다.'; end if;
  if p_order_id is not null then select * into o from public.orders where id = p_order_id; if not found then raise exception '발주서를 찾을 수 없습니다.'; end if; end if;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_user,created_by,urgent)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),p.user_id,auth.uid(),coalesce(p_urgent,false) from public.profiles p where p.active and p.user_id = any(coalesce(p_users,'{}'));
  get diagnostics v_n = row_count;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_dept,created_by,urgent)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),d.dept,auth.uid(),coalesce(p_urgent,false) from (select distinct dept from public.profiles where active and dept <> '' and dept = any(coalesce(p_depts,'{}'))) d;
  get diagnostics v_m = row_count;
  if v_n + v_m = 0 then raise exception '받는 사람을 골라 주세요.'; end if;
  return v_n + v_m;
end $$;

do $mig$
declare f text;
begin
  foreach f in array array['mes_push_group(text)','mes_push_poke()','mes_push_add(uuid[],text,text,text,jsonb)','mes_push_on_notice()','mes_push_on_task()','mes_is_contact(text,text)','mes_notice_on_shipped()','mes_push_tick()','mes_task_json(public.mes_tasks)',
    'mes_push_setup(text,text,jsonb,text)','mes_push_get_config()','claim_mes_push()','finish_mes_push(jsonb)'] loop
    execute 'revoke all on function public.'||f||' from public, anon, authenticated';
  end loop;
  foreach f in array array['mes_push_setup(text,text,jsonb,text)','mes_push_get_config()','claim_mes_push()','finish_mes_push(jsonb)'] loop execute 'grant execute on function public.'||f||' to service_role'; end loop;
  foreach f in array array['get_mes_push(text)','save_mes_push_device(text,text,text,text)','drop_mes_push_device(text)','save_mes_push_setting(text[],boolean)','test_mes_push(text)','create_mes_tasks(uuid[],text[],text,date,uuid,boolean)'] loop
    execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
  end loop;
end $mig$;
select cron.schedule('mes-push-tick','* * * * *','select public.mes_push_tick()');
notify pgrst, 'reload schema';
