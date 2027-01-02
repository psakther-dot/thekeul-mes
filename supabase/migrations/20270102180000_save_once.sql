-- 같은 저장이 두 번 도착하면 한 번만 처리(2027-01-02).
-- 화면이 저장 한 번마다 고유번호(x-mes-request-id)를 붙인다. 서버가 답 없이 연결을 끊으면 브라우저가 같은 요청을 스스로 다시 보내는데,
-- 이때 번호도 같으므로 두 번째를 막는다. 첫 저장이 실패(되돌림)했으면 번호도 같이 사라져 다시 보낸 것이 정상 처리된다.
-- 번호가 없는 요청(서버 프로그램, 예전 화면)과 읽기는 그대로 통과한다.
-- 되돌리기: alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
begin;

create table if not exists public.mes_request_keys(
  key uuid primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists mes_request_keys_created_idx on public.mes_request_keys(created_at);
alter table public.mes_request_keys enable row level security;
revoke all on public.mes_request_keys from public, anon, authenticated;

create or replace function public.mes_pre_request() returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  k text := nullif(current_setting('request.headers', true), '')::json->>'x-mes-request-id';
  u uuid;
begin
  if k is null or k !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then return; end if;
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  u := auth.uid();
  if u is null then return; end if;
  -- 같은 번호의 첫 저장이 아직 처리 중이면 여기서 끝날 때까지 기다린다
  insert into public.mes_request_keys(key, user_id) values (k::uuid, u) on conflict (key) do nothing;
  if not found then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'MES_DUP', 'message', '이미 저장됐습니다.', 'details', null, 'hint', null)::text,
      detail = json_build_object('status', 409, 'headers', json_build_object())::text;
  end if;
  -- 이틀 지난 번호는 가끔 조금씩 지운다
  if random() < 0.02 then
    delete from public.mes_request_keys where key in (
      select r.key from public.mes_request_keys r where r.created_at < now() - interval '2 days' limit 500 for update skip locked);
  end if;
end $fn$;
revoke all on function public.mes_pre_request() from public;
grant execute on function public.mes_pre_request() to anon, authenticated, service_role;

-- 다른 입구 검사가 이미 걸려 있으면 덮어쓰지 않고 멈춘다
do $x$
declare c text;
begin
  select s into c from pg_roles r, unnest(r.rolconfig) s where r.rolname = 'authenticator' and s like 'pgrst.db_pre_request=%';
  if c is not null and c not in ('pgrst.db_pre_request=public.mes_pre_request') then raise exception '이미 다른 입구 검사가 있습니다: %', c; end if;
end $x$;
alter role authenticator set pgrst.db_pre_request = 'public.mes_pre_request';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

commit;
