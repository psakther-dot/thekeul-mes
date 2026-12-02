-- Isolated verification only. This role has no login or members.
create role mes_ecount_verification_operator nologin;
create schema mes_ecount_verification_private;
revoke all on schema mes_ecount_verification_private from public;

create function mes_ecount_verification_private.reserve(p_admin_id uuid, p_header jsonb, p_lines jsonb)
returns boolean
language sql
security definer
set search_path = ''
as $$
    select public.reserve_ecount_reviewed_production_verification(
        '1ac3981d-9fb1-4148-8e12-c8b16006052e'::uuid, p_admin_id, 1, p_header, p_lines
    );
$$;

create function mes_ecount_verification_private.finish(p_status text, p_slip_no text)
returns boolean
language sql
security definer
set search_path = ''
as $$
    select public.finish_ecount_production_verification(
        '1ac3981d-9fb1-4148-8e12-c8b16006052e'::uuid, 1, p_status, p_slip_no
    );
$$;

revoke all on function mes_ecount_verification_private.reserve(uuid,jsonb,jsonb) from public;
revoke all on function mes_ecount_verification_private.finish(text,text) from public;
grant usage on schema mes_ecount_verification_private to mes_ecount_verification_operator;
grant execute on function mes_ecount_verification_private.reserve(uuid,jsonb,jsonb),
    mes_ecount_verification_private.finish(text,text) to mes_ecount_verification_operator;
