begin;
-- Apply after v65 master and project_requests migrations.
create or replace function public.request_mes_project(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text := btrim(p_name); v_normal text;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','sales')) then
  raise exception 'Access denied' using errcode='42501';
 end if;
 if v_name is null or char_length(v_name) not between 1 and 200 then raise exception 'Invalid project name'; end if;
 v_normal := lower(regexp_replace(v_name,'[[:space:]]+','','g'));
 if v_normal = '' then raise exception 'Invalid project name'; end if;
 if exists(select 1 from public.ecount_order_master where kind='project' and lower(regexp_replace(btrim(name),'[[:space:]]+','','g'))=v_normal) then
  raise exception 'Existing project: select its code';
 end if;
 insert into public.mes_project_requests(project_name,requested_by)
 values(v_name,auth.uid())
 on conflict (normalized_name) where status in ('pending','processing','unknown','success') do nothing
 returning id into v_id;
 if v_id is null then raise exception 'Existing project request: contact administrator'; end if;
 return v_id;
end;
$$;
revoke all on function public.request_mes_project(text) from public,anon,authenticated;
grant execute on function public.request_mes_project(text) to authenticated;
create or replace function public.get_mes_project_request(p_id uuid)
returns table(id uuid,project_name text,status text,ecount_code text)
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','sales')) then
  raise exception 'Access denied' using errcode='42501';
 end if;
 return query select r.id,r.project_name,r.status,r.ecount_code from public.mes_project_requests r
 where r.id=p_id and (r.requested_by=auth.uid() or exists(select 1 from public.profiles where user_id=auth.uid() and role='admin'));
end;
$$;
revoke all on function public.get_mes_project_request(uuid) from public,anon,authenticated;
grant execute on function public.get_mes_project_request(uuid) to authenticated;
commit;
notify pgrst,'reload schema';
