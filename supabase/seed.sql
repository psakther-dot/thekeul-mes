-- 로컬 개발 전용 시드. `npx supabase start`(최초) / `npx supabase db reset` 때 자동 실행된다.
-- 운영 DB에서 실행하지 않는다. 운영 계정·비밀번호를 넣지 않는다.
-- 테스트 관리자: admin@local.test / local-admin-1234

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
) values (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated', 'admin@local.test',
  extensions.crypt('local-admin-1234', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(),
  '', '', '', ''
) on conflict (id) do nothing;

insert into auth.identities (
  id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
) values (
  '11111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  'email',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"admin@local.test","email_verified":true}',
  now(), now(), now()
) on conflict do nothing;

insert into public.profiles (user_id, display_name, role)
values ('11111111-1111-4111-8111-111111111111', '로컬관리자', 'admin')
on conflict (user_id) do update set role = 'admin', stage = null;
