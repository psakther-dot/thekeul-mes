-- Draft migration: review and test before applying.
-- Queue only. No ERP calls or automatic worker activation.
begin;
create table if not exists public.mes_project_requests (
 id uuid primary key default gen_random_uuid(),
 project_name text not null check (char_length(btrim(project_name)) between 1 and 200),
 normalized_name text generated always as (lower(regexp_replace(btrim(project_name), '[[:space:]]+', '', 'g'))) stored,
 requested_by uuid not null default auth.uid() references auth.users(id),
 status text not null default 'pending' check (status in ('pending','processing','success','failed','unknown','cancelled')),
 ecount_code text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (status <> 'success' or nullif(btrim(ecount_code),'') is not null)
);
create unique index if not exists mes_project_requests_open_name
 on public.mes_project_requests(normalized_name)
 where status in ('pending','processing','unknown','success');
alter table public.mes_project_requests enable row level security;
revoke all on public.mes_project_requests from public, anon, authenticated;
grant select, insert, update on public.mes_project_requests to service_role;
-- Intentionally no authenticated policies or enqueue endpoint yet.
-- Add role-checked RPC and audited worker transitions in a later migration.
commit;
