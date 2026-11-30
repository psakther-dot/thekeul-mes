-- Run in Supabase SQL Editor. No public anonymous access.
create extension if not exists pgcrypto;
create table if not exists public.profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default '',
 role text not null check (role in ('admin','sales','worker')),
 stage text check (stage in ('cut','bend','weld','plate','paint') or stage is null),
 created_at timestamptz not null default now(),
 constraint worker_stage check (role <> 'worker' or stage is not null)
);
create table if not exists public.orders (
 id uuid primary key default gen_random_uuid(), order_no text not null unique,
 customer text not null, project text not null default '', due_date date,
 created_at timestamptz not null default now()
);
create table if not exists public.order_lines (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id) on delete cascade,
 line_no integer not null, item_name text not null, spec text not null default '', thickness text not null default '',
 treatment text not null default '', order_qty numeric(14,3) not null check(order_qty>0),
 order_unit text not null check(order_unit in ('M','EA')),
 production_unit text not null default 'EA' check(production_unit in ('M','EA')),
 factor numeric(14,3) not null default 1 check(factor>0),
 unique(order_id,line_no),
 constraint unit_factor check (order_unit <> production_unit or factor=1)
);
-- factor = number of ORDER units per 1 PRODUCTION unit, e.g. 3 M per 1 EA.
create table if not exists public.line_stages (
 line_id uuid not null references public.order_lines(id) on delete cascade,
 stage text not null check(stage in ('cut','bend','weld','plate','paint')),
 sort_order integer not null default 0,
 primary key(line_id,stage)
);
create table if not exists public.production_entries (
 id uuid primary key default gen_random_uuid(), line_id uuid not null, stage text not null,
 qty numeric(14,3) not null check(qty>0), created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 foreign key(line_id,stage) references public.line_stages(line_id,stage)
);
create index if not exists production_entries_line_stage_idx on public.production_entries(line_id,stage);
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and role='admin')
$$;
create or replace function public.can_read() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()))
$$;
create or replace function public.can_write_stage(s text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and (role='admin' or (role='worker' and stage=s)))
$$;
create or replace function public.record_production(p_line_id uuid,p_stage text,p_qty numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_plan numeric; v_done numeric;
begin
 if not public.can_write_stage(p_stage) then raise exception 'No stage permission'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'Quantity must be positive'; end if;
 -- Lock the order line to serialize concurrent submissions for same line.
 select l.order_qty/l.factor into v_plan from public.order_lines l
 join public.line_stages s on s.line_id=l.id and s.stage=p_stage
 where l.id=p_line_id for update of l;
 if v_plan is null then raise exception 'Stage not assigned'; end if;
 select coalesce(sum(qty),0) into v_done from public.production_entries where line_id=p_line_id and stage=p_stage;
 if v_done+p_qty>v_plan then raise exception 'Quantity exceeds plan'; end if;
 insert into public.production_entries(line_id,stage,qty,created_by) values(p_line_id,p_stage,p_qty,auth.uid()) returning id into v_id;
 return v_id;
end $$;
revoke all on function public.record_production(uuid,text,numeric) from public;
grant execute on function public.record_production(uuid,text,numeric) to authenticated;
alter table public.profiles enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.line_stages enable row level security;
alter table public.production_entries enable row level security;
create policy profiles_select on public.profiles for select to authenticated using (user_id=(select auth.uid()) or public.is_admin());
create policy profiles_admin_insert on public.profiles for insert to authenticated with check (public.is_admin());
create policy profiles_admin_update on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy orders_read on public.orders for select to authenticated using (public.can_read());
create policy lines_read on public.order_lines for select to authenticated using (public.can_read());
create policy stages_read on public.line_stages for select to authenticated using (public.can_read());
create policy entries_read on public.production_entries for select to authenticated using (public.can_read());
create policy orders_admin on public.orders for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy lines_admin on public.order_lines for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy stages_admin on public.line_stages for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- entries are only inserted through RPC; no direct insert/update/delete policies.
