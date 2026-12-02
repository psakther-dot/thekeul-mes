-- Apply after mes_production_approval_draft.sql, only after deployment review.
begin;
create table public.mes_production_changes (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references public.order_lines(id),
  before_plan jsonb not null,
  after_plan jsonb not null,
  reason text not null check (length(reason) between 1 and 1000),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  approved_by uuid,
  approved_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  check ((cancelled_by is null) = (cancelled_at is null)),
  check (approved_at is null or cancelled_at is null),
  check ((approved_by is null) = (approved_at is null))
);
create unique index mes_production_one_pending_change
  on public.mes_production_changes(line_id) where approved_at is null and cancelled_at is null;
alter table public.mes_production_changes enable row level security;
revoke all on public.mes_production_changes from public, anon, authenticated, service_role;
grant select on public.mes_production_changes to authenticated;
create policy mes_production_change_read on public.mes_production_changes
  for select to authenticated using (public.is_admin());

create table public.mes_production_change_permits (
  transaction_id xid8 primary key,
  line_id uuid not null
);
alter table public.mes_production_change_permits enable row level security;
revoke all on public.mes_production_change_permits from public, anon, authenticated, service_role;

create or replace function public.guard_approved_production_order_changes()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  approved boolean;
  affected uuid;
  changing_line uuid;
begin
  if tg_table_name='mes_sales_orders' then
    select exists(select from public.mes_production_approvals where sales_order_id=old.id) into approved;
  elsif tg_table_name='orders' then
    select exists(select from public.mes_production_approvals where production_order_id=old.id) into approved;
    if approved and tg_op='UPDATE' then
      if (to_jsonb(old)-'shipment_status')=(to_jsonb(new)-'shipment_status') then return new; end if;
    end if;
  elsif tg_table_name='order_lines' then
    if tg_op='INSERT' then affected := new.order_id; else affected := old.order_id; end if;
    select exists(select from public.mes_production_approvals where production_order_id=affected) into approved;
    if tg_op='UPDATE' then
      if old.order_id=new.order_id and old.id=new.id then changing_line := old.id; end if;
      if not approved then
        select exists(select from public.mes_production_approvals where production_order_id=new.order_id) into approved;
      end if;
    end if;
  else
    if tg_op='INSERT' then affected := new.line_id; else affected := old.line_id; end if;
    select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
      where l.id=affected) into approved;
    if tg_op='UPDATE' then
      if old.line_id=new.line_id then changing_line := affected; end if;
      if not approved then
        select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
          where l.id=new.line_id) into approved;
      end if;
    else changing_line := affected;
    end if;
  end if;
  if approved and not exists(select from public.mes_production_change_permits
    where transaction_id=pg_current_xact_id() and line_id=changing_line) then
    raise exception 'Production already approved; a change approval is required';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create function public.mes_production_line_snapshot(p_line_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('quantity',l.order_qty,'spec',l.spec,
    'stages',coalesce((select jsonb_agg(s.stage order by s.sort_order,s.stage)
      from public.line_stages s where s.line_id=l.id),'[]'::jsonb))
  from public.order_lines l where l.id=p_line_id
$$;

create function public.request_mes_production_change(
  p_line_id uuid, p_quantity numeric, p_spec text, p_stages text[], p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare line public.order_lines; current_plan jsonb; proposed jsonb; request_id uuid;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrator required'; end if;
  select l.* into line from public.order_lines l join public.mes_production_approvals a
    on a.production_order_id=l.order_id where l.id=p_line_id for update of l;
  if not found then raise exception 'Approved production line required'; end if;
  if p_quantity is null or p_quantity<=0 or p_quantity>=1000000000 or p_spec is null or length(p_spec)>500
    or p_stages is null or cardinality(p_stages) not between 1 and 6 or array_position(p_stages,null) is not null
    or not p_stages <@ array['cut','bend','weld','plate','paint','form']::text[]
    or cardinality(p_stages)<>(select count(distinct value) from unnest(p_stages) as x(value))
    or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Invalid production change'; end if;
  current_plan := public.mes_production_line_snapshot(p_line_id);
  proposed := jsonb_build_object('quantity',p_quantity,'spec',btrim(p_spec),'stages',to_jsonb(p_stages));
  if proposed=current_plan then raise exception 'No changes to approve'; end if;
  insert into public.mes_production_changes(line_id,before_plan,after_plan,reason,requested_by)
    values(p_line_id,current_plan,proposed,btrim(p_reason),auth.uid()) returning id into request_id;
  return request_id;
end;
$$;

create function public.approve_mes_production_change(p_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare change public.mes_production_changes; line public.order_lines; stages text[]; quantity numeric;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrator required'; end if;
  select * into change from public.mes_production_changes where id=p_request_id for update;
  if not found then raise exception 'Production change not found'; end if;
  if change.cancelled_at is not null then raise exception 'Production change was cancelled'; end if;
  if change.approved_at is not null then return change.line_id; end if;
  select * into line from public.order_lines where id=change.line_id for update;
  if not found or public.mes_production_line_snapshot(line.id) is distinct from change.before_plan then
    raise exception 'Current plan changed; reload';
  end if;
  if exists(select from public.orders where id=line.order_id and shipment_status='shipped') then
    raise exception 'Shipped order cannot be changed';
  end if;
  quantity := (change.after_plan->>'quantity')::numeric;
  select array_agg(value order by n) into stages from jsonb_array_elements_text(change.after_plan->'stages') with ordinality x(value,n);
  if exists(select from public.production_entries e where e.line_id=line.id and not e.stage=any(stages))
    or exists(select from public.production_corrections c where c.line_id=line.id and not c.stage=any(stages)) then
    raise exception 'A process with recorded activity cannot be removed';
  end if;
  if exists(select from public.line_stages s where s.line_id=line.id and
    coalesce((select sum(e.qty) from public.production_entries e where e.line_id=line.id and e.stage=s.stage),0)
    - coalesce((select sum(c.qty) from public.production_corrections c where c.line_id=line.id and c.stage=s.stage),0)
    > quantity/line.factor) then
    raise exception 'New production quantity is below recorded completion';
  end if;

  insert into public.mes_production_change_permits values(pg_current_xact_id(),line.id);
  update public.order_lines set order_qty=quantity,spec=change.after_plan->>'spec' where id=line.id;
  delete from public.line_stages where line_id=line.id and not stage=any(stages);
  insert into public.line_stages(line_id,stage,sort_order)
    select line.id,value,n::integer from unnest(stages) with ordinality x(value,n)
    on conflict(line_id,stage) do update set sort_order=excluded.sort_order;
  delete from public.mes_production_change_permits where transaction_id=pg_current_xact_id();
  update public.mes_production_changes set approved_by=auth.uid(),approved_at=now() where id=p_request_id;
  return line.id;
end;
$$;

revoke all on function public.mes_production_line_snapshot(uuid),
 public.request_mes_production_change(uuid,numeric,text,text[],text),
 public.approve_mes_production_change(uuid) from public, anon, authenticated, service_role;
grant execute on function public.request_mes_production_change(uuid,numeric,text,text[],text),
 public.approve_mes_production_change(uuid) to authenticated;
create function public.cancel_mes_production_change(p_request_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrator required'; end if;
  update public.mes_production_changes set cancelled_by=auth.uid(),cancelled_at=now()
  where id=p_request_id and approved_at is null and cancelled_at is null;
  return found;
end;
$$;
revoke all on function public.cancel_mes_production_change(uuid) from public, anon, authenticated, service_role;
grant execute on function public.cancel_mes_production_change(uuid) to authenticated;
commit;
