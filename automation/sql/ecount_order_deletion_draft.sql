-- Review and test on an isolated database before applying to production.
begin;

create table public.mes_order_delete_requests (
  order_id uuid primary key references public.mes_sales_orders(id),
  order_revision integer not null,
  slip_no text not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  constraint mes_order_delete_confirmation_pair
    check ((confirmed_by is null) = (confirmed_at is null))
);
alter table public.mes_order_delete_requests enable row level security;
revoke all on public.mes_order_delete_requests from public, anon, authenticated, service_role;
grant select on public.mes_order_delete_requests to authenticated;
create policy mes_order_delete_read on public.mes_order_delete_requests
for select to authenticated using (
  exists (select from public.profiles p where p.user_id = (select auth.uid())
    and p.role in ('admin', 'sales'))
);

create function public.request_mes_order_deletion(p_order_id uuid, p_revision integer)
returns public.mes_order_delete_requests
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  request public.mes_order_delete_requests;
  slip text;
begin
  if not exists (select from public.profiles where user_id = actor and role in ('admin', 'sales')) then
    raise exception 'Order deletion request denied';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
  perform 1 from public.mes_sales_orders where id=p_order_id and revision=p_revision for update;
  if not found then raise exception 'Order changed; reload first'; end if;
  select * into request from public.mes_order_delete_requests where order_id=p_order_id;
  if found then return request; end if;

  select t.slip_nos->>0 into slip from public.mes_ecount_transmissions t
  where t.order_id=p_order_id and t.order_revision=p_revision
    and t.environment='production' and t.status='success'
    and case when jsonb_typeof(t.slip_nos)='array' then jsonb_array_length(t.slip_nos)=1 else false end
  for update;
  if nullif(btrim(slip),'') is null then
    raise exception 'A confirmed production slip is required';
  end if;
  insert into public.mes_order_delete_requests(order_id,order_revision,slip_no,requested_by)
  values(p_order_id,p_revision,slip,actor) returning * into request;
  return request;
end;
$$;

create function public.confirm_mes_order_deletion(p_order_id uuid, p_revision integer, p_slip_no text)
returns public.mes_order_delete_requests
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  request public.mes_order_delete_requests;
begin
  if not exists (select from public.profiles where user_id=actor and role='admin') then
    raise exception 'Deletion confirmation requires an administrator';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
  select * into request from public.mes_order_delete_requests where order_id=p_order_id for update;
  if not found or request.order_revision is distinct from p_revision
      or request.slip_no is distinct from btrim(p_slip_no) then
    raise exception 'Order revision or slip number does not match the pending request';
  end if;
  if request.confirmed_at is not null then return request; end if;
  update public.mes_order_delete_requests set confirmed_by=actor, confirmed_at=now()
  where order_id=p_order_id returning * into request;
  return request;
end;
$$;

revoke all on function public.request_mes_order_deletion(uuid,integer),
  public.confirm_mes_order_deletion(uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.request_mes_order_deletion(uuid,integer),
  public.confirm_mes_order_deletion(uuid,integer,text) to authenticated;
commit;
