begin;
create table if not exists public.mes_sales_counters (ym text primary key, last_no bigint not null);
create table if not exists public.mes_sales_orders (id uuid primary key, order_no text unique not null, header jsonb not null, lines jsonb not null, revision integer not null default 1, updated_at timestamptz not null default now());
alter table public.mes_sales_counters enable row level security;
alter table public.mes_sales_orders enable row level security;
revoke all on public.mes_sales_counters, public.mes_sales_orders from public, anon, authenticated;
grant select on public.mes_sales_orders to authenticated;
drop policy if exists sales_read on public.mes_sales_orders;
create policy sales_read on public.mes_sales_orders for select to authenticated using (exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','sales')));
create or replace function public.save_mes_sales_order(p_id uuid,p_revision integer,p_header jsonb,p_lines jsonb) returns public.mes_sales_orders language plpgsql security definer set search_path='' as $$
declare r public.mes_sales_orders; ym_key text; seq bigint;
begin
 if not exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','sales')) then raise exception 'Access denied'; end if;
 if p_id is null or p_revision is null or p_revision<0 or jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Invalid order'; end if;
 if jsonb_array_length(p_lines) not between 1 and 1000 or not exists(select 1 from public.ecount_customers where cust_cd=p_header->>'customerCode' and is_active) then raise exception 'Invalid customer or lines'; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) l where coalesce(l->>'code','')='' or coalesce(l->>'name','')='' or coalesce((l->>'qty')::numeric,0)<=0 or (l->>'price') is null or (l->>'price')::numeric<0) then raise exception 'Invalid item'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into r from public.mes_sales_orders where id=p_id for update;
 if found then
  if p_revision=0 then return r; end if;
  if r.revision<>p_revision then raise exception 'Order changed; reload first'; end if;
  update public.mes_sales_orders set header=p_header||jsonb_build_object('number',r.order_no),lines=p_lines,revision=revision+1,updated_at=now() where id=p_id returning * into r;
 else
  if p_revision<>0 then raise exception 'Order not found'; end if;
  ym_key:=to_char(now() at time zone 'Asia/Seoul','YYMM');
  insert into public.mes_sales_counters(ym,last_no) values(ym_key,1) on conflict(ym) do update set last_no=public.mes_sales_counters.last_no+1 returning last_no into seq;
  insert into public.mes_sales_orders(id,order_no,header,lines) values(p_id,'MES'||ym_key||'-'||lpad(seq::text,greatest(3,length(seq::text)),'0'),p_header,p_lines) returning * into r;
  update public.mes_sales_orders set header=p_header||jsonb_build_object('number',r.order_no) where id=p_id returning * into r;
 end if;
 return r;
end; $$;
revoke all on function public.save_mes_sales_order(uuid,integer,jsonb,jsonb) from public,anon;
grant execute on function public.save_mes_sales_order(uuid,integer,jsonb,jsonb) to authenticated;
commit;
notify pgrst,'reload schema';
