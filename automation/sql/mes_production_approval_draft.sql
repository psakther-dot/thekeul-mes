-- Production approval migration candidate. Verify in isolation before deployment.
begin;

create table public.mes_production_templates (
  product_code text primary key check (btrim(product_code) <> ''),
  production_unit text not null check (production_unit in ('M','EA','SET')),
  factor numeric not null check (factor > 0 and factor < 1000000000),
  stages text[] not null check (cardinality(stages) between 1 and 6
    and array_position(stages, null) is null
    and stages <@ array['cut','bend','weld','plate','paint','form']::text[])
);

create table public.mes_production_approvals (
  sales_order_id uuid primary key references public.mes_sales_orders(id),
  production_order_id uuid not null unique references public.orders(id),
  sales_revision integer not null,
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  work_note text not null,
  line_plan jsonb not null
);

alter table public.mes_production_templates enable row level security;
alter table public.mes_production_approvals enable row level security;
revoke all on public.mes_production_templates, public.mes_production_approvals from public, anon, authenticated;
grant select on public.mes_production_templates, public.mes_production_approvals to authenticated;
grant insert, update, delete on public.mes_production_templates to authenticated;
create policy mes_production_template_admin on public.mes_production_templates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy mes_production_approval_read on public.mes_production_approvals for select to authenticated
  using (exists (select from public.profiles p where p.user_id=(select auth.uid()) and p.role in ('admin','sales')));

create function public.approve_mes_sales_production(
  p_order_id uuid, p_revision integer, p_note text, p_plan jsonb
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare
  actor uuid := auth.uid();
  source public.mes_sales_orders;
  prior public.mes_production_approvals;
  work_id uuid;
  line_id uuid;
  item jsonb;
  plan jsonb;
  stages text[];
  source_unit text;
  work_unit text;
  ratio numeric;
  quantity numeric;
  price numeric;
  i integer;
  note text := btrim(coalesce(p_note,''));
begin
  if not public.is_admin() or actor is null then raise exception 'Production approval requires an administrator'; end if;
  if p_order_id is null or p_revision is null or length(note)>4000 then raise exception 'Invalid approval'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text,0));
  select * into source from public.mes_sales_orders where id=p_order_id for update;
  if not found or source.revision <> p_revision then raise exception 'Order changed; reload first'; end if;
  select * into prior from public.mes_production_approvals where sales_order_id=p_order_id;
  if found then
    if prior.sales_revision=p_revision and prior.work_note=note and prior.line_plan=p_plan then
      return prior.production_order_id;
    end if;
    raise exception 'Production already approved; a change approval is required';
  end if;
  if exists(select from public.mes_order_delete_requests where order_id=p_order_id) then
    raise exception 'Order has a deletion request';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'array' or jsonb_typeof(source.lines) is distinct from 'array' then
    raise exception 'Invalid production plan';
  end if;
  if jsonb_array_length(source.lines) not between 1 and 1000
     or jsonb_array_length(source.lines) <> jsonb_array_length(p_plan) then
    raise exception 'Every saved line needs a production plan';
  end if;
  if exists(select from public.orders where order_no=source.order_no) then
    raise exception 'Existing production order number; manual reconciliation required';
  end if;

  insert into public.orders(order_no,customer,project,due_date,customer_contact,our_contact,
      order_remark,special_note,freight_terms,site_address)
  values(source.order_no, source.header->>'customer', coalesce(source.header->>'project',''),
     nullif(source.header->>'due','')::date, source.header->>'customerContact', source.header->>'ourContact',
     source.header->>'remark', note, source.header->>'freight', source.header->>'address')
  returning id into work_id;

  for i in 0..jsonb_array_length(source.lines)-1 loop
    item := source.lines->i;
    plan := p_plan->i;
    if jsonb_typeof(plan->'stages') is distinct from 'array' then
      raise exception 'Select processes for line %', i+1;
    end if;
    select array_agg(value order by n) into stages
      from jsonb_array_elements_text(plan->'stages') with ordinality as x(value,n);
    source_unit := upper(btrim(coalesce(item->>'unit','')));
    work_unit := upper(btrim(coalesce(plan->>'productionUnit','')));
    ratio := (plan->>'factor')::numeric;
    quantity := (item->>'qty')::numeric;
    price := (item->>'price')::numeric;
    if source_unit not in ('M','EA','SET') or work_unit not in ('M','EA','SET')
       or ratio is null or ratio <= 0 or ratio >= 1000000000 or (source_unit=work_unit and ratio<>1)
       or quantity is null or quantity<=0 or quantity>=1000000000
       or price is null or price<0 or price>=1000000000000
       or btrim(coalesce(item->>'name',''))=''
       or stages is null or cardinality(stages) not between 1 and 6
       or array_position(stages, null) is not null
       or not stages <@ array['cut','bend','weld','plate','paint','form']::text[]
       or cardinality(stages) <> (select count(distinct value) from unnest(stages) as s(value)) then
      raise exception 'Check processes, quantity and units for line %', i+1;
    end if;
    insert into public.order_lines(order_id,line_no,item_name,spec,thickness,order_qty,order_unit,
        production_unit,factor,item_weight,item_note)
    values(work_id,i+1,item->>'name',coalesce(item->>'spec',''),coalesce(item->>'thickness',''),
      quantity,source_unit,work_unit,ratio,item->>'weight',item->>'note')
    returning id into line_id;
    insert into public.line_stages(line_id,stage,sort_order)
      select line_id,value,n::integer from unnest(stages) with ordinality as x(value,n);
    insert into public.line_prices(line_id,unit_price,amount)
      values(line_id,price,round(quantity*price));
  end loop;
  insert into public.mes_production_approvals(sales_order_id,production_order_id,sales_revision,approved_by,work_note,line_plan)
    values(p_order_id,work_id,p_revision,actor,note,p_plan);
  return work_id;
end;
$$;
revoke all on function public.approve_mes_sales_production(uuid,integer,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.approve_mes_sales_production(uuid,integer,text,jsonb) to authenticated;

-- All interactive initial creation now goes through the approval transaction.
revoke insert on public.orders from anon, authenticated;

create function public.guard_approved_production_order_changes()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  approved boolean;
  affected uuid;
begin
  if tg_table_name='mes_sales_orders' then
    affected := old.id;
    select exists(select from public.mes_production_approvals where sales_order_id=affected) into approved;
  elsif tg_table_name='orders' then
    affected := old.id;
    select exists(select from public.mes_production_approvals where production_order_id=affected) into approved;
    if approved and tg_op='UPDATE' then
      if (to_jsonb(old)-'shipment_status')=(to_jsonb(new)-'shipment_status') then return new; end if;
    end if;
  elsif tg_table_name='order_lines' then
    if tg_op='INSERT' then affected := new.order_id; else affected := old.order_id; end if;
    select exists(select from public.mes_production_approvals where production_order_id=affected) into approved;
    if not approved and tg_op='UPDATE' then
      select exists(select from public.mes_production_approvals where production_order_id=new.order_id) into approved;
    end if;
  else
    if tg_op='INSERT' then affected := new.line_id; else affected := old.line_id; end if;
    select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
                  where l.id=affected) into approved;
    if not approved and tg_op='UPDATE' then
      select exists(select from public.mes_production_approvals a join public.order_lines l on l.order_id=a.production_order_id
                    where l.id=new.line_id) into approved;
    end if;
  end if;
  if approved then raise exception 'Production already approved; a change approval is required'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_approved_production_order_changes() from public, anon, authenticated, service_role;
create trigger mes_approved_sales_guard before update or delete on public.mes_sales_orders
for each row execute function public.guard_approved_production_order_changes();
create trigger mes_approved_order_guard before update or delete on public.orders
for each row execute function public.guard_approved_production_order_changes();
create trigger mes_approved_line_guard before insert or update or delete on public.order_lines
for each row execute function public.guard_approved_production_order_changes();
create trigger mes_approved_stage_guard before insert or update or delete on public.line_stages
for each row execute function public.guard_approved_production_order_changes();
commit;
