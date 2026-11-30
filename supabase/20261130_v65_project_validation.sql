begin;
create or replace function public.validate_mes_order_project(p_order_id uuid,p_revision integer)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((
 select case
 when nullif(btrim(o.header->>'project'),'') is null then
 nullif(btrim(o.header->>'projectCode'),'') is null and nullif(btrim(o.header->>'projectRequestId'),'') is null
 else exists(select 1 from public.ecount_order_master m
 where m.kind='project' and m.is_active and m.code=o.header->>'projectCode' and m.name=o.header->>'project')
 and (nullif(btrim(o.header->>'projectRequestId'),'') is null or exists(
 select 1 from public.mes_project_requests r where r.id::text=o.header->>'projectRequestId'
 and r.status='success' and r.ecount_code=o.header->>'projectCode' and r.project_name=o.header->>'project'))
 end from public.mes_sales_orders o where o.id=p_order_id and o.revision=p_revision
 ),false);
$$;
revoke all on function public.validate_mes_order_project(uuid,integer) from public,anon,authenticated;
grant execute on function public.validate_mes_order_project(uuid,integer) to service_role;
grant select on public.ecount_order_master to service_role;
commit;
notify pgrst,'reload schema';
