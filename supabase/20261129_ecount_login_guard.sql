-- v50: ECOUNT login one-shot guard. Run once in Supabase SQL Editor.
create table if not exists public.ecount_login_guard (
 id integer primary key check (id = 1),
 gate text not null default 'locked' check (gate in ('locked','armed','in_flight')),
 attempts integer not null default 0 check (attempts >= 0),
 allowed_attempts integer not null default 1 check (allowed_attempts = 1),
 last_attempt_id uuid,
 updated_at timestamptz not null default now()
);
insert into public.ecount_login_guard(id) values (1) on conflict (id) do nothing;
create table if not exists public.ecount_login_attempts (
 id uuid primary key,
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 outcome text not null default 'started' check (outcome in ('started','success','error')),
 upstream_http_status integer,
 api_status text,
 api_error_code text,
 diagnostic jsonb not null default '{}'::jsonb
);
alter table public.ecount_login_guard enable row level security;
alter table public.ecount_login_attempts enable row level security;
revoke all on public.ecount_login_guard from anon, authenticated, public;
revoke all on public.ecount_login_attempts from anon, authenticated, public;
create or replace function public.ecount_login_claim() returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare v_id uuid := gen_random_uuid(); v_attempts integer;
begin
 update public.ecount_login_guard set gate='in_flight', attempts=attempts+1,
 last_attempt_id=v_id, updated_at=now()
 where id=1 and gate='armed' and attempts<allowed_attempts
 returning attempts into v_attempts;
 if not found then return jsonb_build_object('ok',false,'code','LOGIN_LOCKED'); end if;
 insert into public.ecount_login_attempts(id) values(v_id);
 return jsonb_build_object('ok',true,'attempt_id',v_id);
end $fn$;
create or replace function public.ecount_login_finish(
 p_attempt_id uuid,p_outcome text,p_upstream_http_status integer default null,
 p_api_status text default null,p_api_error_code text default null,
 p_diagnostic jsonb default '{}'::jsonb
) returns boolean language plpgsql security definer set search_path = '' as $fn$
declare v_id uuid;
begin
 if p_outcome not in ('success','error') then raise exception 'Invalid outcome'; end if;
 update public.ecount_login_attempts set outcome=p_outcome, finished_at=now(),
 upstream_http_status=p_upstream_http_status,api_status=left(p_api_status,40),
 api_error_code=left(p_api_error_code,80),diagnostic=coalesce(p_diagnostic,'{}'::jsonb)
 where id=p_attempt_id and outcome='started' returning id into v_id;
 if v_id is null then return false; end if;
 update public.ecount_login_guard set gate='locked',updated_at=now()
 where id=1 and gate='in_flight' and last_attempt_id=p_attempt_id;
 if not found then raise exception 'Login guard lock failed'; end if;
 return true;
end $fn$;
revoke all on function public.ecount_login_claim() from public,anon,authenticated;
revoke all on function public.ecount_login_finish(uuid,text,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ecount_login_claim() to service_role;
grant execute on function public.ecount_login_finish(uuid,text,integer,text,text,jsonb) to service_role;
-- Important: Do NOT arm yet. Gate remains locked.
