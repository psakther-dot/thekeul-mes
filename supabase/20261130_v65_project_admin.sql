begin;
create or replace function public.list_mes_project_requests()
returns table(id uuid,project_name text,status text,ecount_code text,created_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.profiles where user_id=auth.uid() and role='admin') then
 raise exception 'Access denied' using errcode='42501'; end if;
 return query select r.id,r.project_name,r.status,r.ecount_code,r.created_at
 from public.mes_project_requests r order by r.created_at desc,r.id limit 200;
end;
$$;
revoke all on function public.list_mes_project_requests() from public,anon,authenticated;
grant execute on function public.list_mes_project_requests() to authenticated;
commit;
notify pgrst,'reload schema';
