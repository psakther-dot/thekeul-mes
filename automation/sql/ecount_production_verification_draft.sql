-- Isolated verification only. Do not apply to the operating database.
-- The administrator's one-use payload approval is checked by the caller.
create function public.reserve_ecount_production_verification(
    p_order_id uuid, p_user_id uuid, p_revision integer
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
    target public.mes_sales_orders;
begin
    if p_order_id is null or p_revision is null or not exists (
        select 1 from public.profiles where user_id = p_user_id and role = 'admin'
    ) then
        return false;
    end if;

    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
    select * into target from public.mes_sales_orders
      where id = p_order_id and revision = p_revision for update;
    if not found then return false; end if;
    if pg_catalog.jsonb_typeof(target.lines) is distinct from 'array' then return false; end if;
    if pg_catalog.jsonb_array_length(target.lines) <> 1 then return false; end if;

    insert into public.mes_ecount_transmissions
        (order_id, order_no, status, environment, attempt_count, order_revision, requested_by, updated_at)
    values (p_order_id, target.order_no, 'sending', 'production', 1, p_revision, p_user_id, now())
    on conflict do nothing;
    return found;
end;
$$;

create function public.finish_ecount_production_verification(
    p_order_id uuid, p_revision integer, p_status text, p_slip_no text
) returns boolean
language plpgsql
set search_path = ''
as $$
begin
    if p_status is null or p_status not in ('success','failed','unknown') then
        return false;
    end if;
    if p_status = 'success' then
        if p_slip_no is null or btrim(p_slip_no) = '' or length(p_slip_no) > 20 then
            return false;
        end if;
    elsif p_slip_no is not null then
        return false;
    end if;

    update public.mes_ecount_transmissions
    set status = p_status,
        slip_nos = case when p_status = 'success' then jsonb_build_array(p_slip_no) else null end,
        sent_at = case when p_status = 'success' then now() else null end,
        updated_at = now()
    where order_id = p_order_id and order_revision = p_revision
      and environment = 'production' and attempt_count = 1 and status = 'sending';
    return found;
end;
$$;

revoke execute on function public.reserve_ecount_production_verification(uuid,uuid,integer) from public;
revoke execute on function public.finish_ecount_production_verification(uuid,integer,text,text) from public;

-- Compare the reviewed snapshot while holding the same lock used for order edits.
create function public.reserve_ecount_reviewed_production_verification(
    p_order_id uuid, p_user_id uuid, p_revision integer, p_header jsonb, p_lines jsonb
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
    target public.mes_sales_orders;
begin
    if p_order_id is null or p_revision is null or p_header is null or p_lines is null then
        return false;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
    select * into target from public.mes_sales_orders
      where id = p_order_id and revision = p_revision for update;
    if not found or target.header is distinct from p_header or target.lines is distinct from p_lines then
        return false;
    end if;
    return public.reserve_ecount_production_verification(p_order_id,p_user_id,p_revision);
end;
$$;

revoke execute on function public.reserve_ecount_reviewed_production_verification(uuid,uuid,integer,jsonb,jsonb) from public;
