begin;
create table if not exists public.ecount_order_master (
 kind text not null check(kind in ('project','employee')),
 code text not null check(length(code) between 1 and 50),
 name text not null check(length(name) between 1 and 500),
 is_active boolean not null default true,
 primary key(kind,code)
);
alter table public.ecount_order_master enable row level security;
revoke all on public.ecount_order_master from public,anon,authenticated;
grant select,insert,update on public.ecount_order_master to authenticated;
drop policy if exists master_read on public.ecount_order_master;
create policy master_read on public.ecount_order_master for select to authenticated using (exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','sales')));
drop policy if exists master_insert on public.ecount_order_master;
create policy master_insert on public.ecount_order_master for insert to authenticated with check (exists(select 1 from public.profiles where user_id=auth.uid() and role='admin'));
drop policy if exists master_update on public.ecount_order_master;
create policy master_update on public.ecount_order_master for update to authenticated using (exists(select 1 from public.profiles where user_id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where user_id=auth.uid() and role='admin'));
commit;
notify pgrst,'reload schema';
