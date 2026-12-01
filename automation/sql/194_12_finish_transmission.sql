-- Verified DB snapshot; not an automatic migration.
CREATE OR REPLACE FUNCTION public.finish_ecount_transmission(p_order_id uuid, p_attempt_count integer, p_status text, p_slip_nos jsonb DEFAULT NULL::jsonb, p_error_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    t public.mes_ecount_transmissions;
BEGIN
    IF p_status IS NULL
       OR p_status NOT IN ('success', 'failed', 'unknown') THEN
        RAISE EXCEPTION 'Invalid transmission status';
    END IF;

    IF p_status = 'success' THEN
        IF jsonb_typeof(p_slip_nos) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Missing slip numbers';
        END IF;

        IF jsonb_array_length(p_slip_nos) <> 1 THEN
            RAISE EXCEPTION 'Missing slip numbers';
        END IF;
    END IF;

    IF p_status = 'success' THEN
        IF jsonb_typeof(p_slip_nos->0) IS DISTINCT FROM 'string' OR (p_slip_nos->>0) !~ '[^[:space:]]' THEN
            RAISE EXCEPTION 'Invalid slip number';
        END IF;
    ELSIF p_slip_nos IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected slip numbers';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_order_id::text, 0)
    );

    UPDATE public.mes_ecount_transmissions
    SET
        status = p_status,
        slip_nos = p_slip_nos,
        error_message = left(p_error_message, 2000),
        sent_at = CASE
            WHEN p_status = 'success' THEN NOW()
            ELSE NULL
        END,
        updated_at = NOW()
    WHERE order_id = p_order_id
      AND status = 'sending'
      AND environment = 'test'
      AND attempt_count = p_attempt_count
    RETURNING * INTO t;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid transmission attempt';
    END IF;

    RETURN jsonb_build_object(
        'order_id', t.order_id,
        'order_no', t.order_no,
        'status', t.status,
        'slip_nos', t.slip_nos,
        'sent_at', t.sent_at,
        'attempt_count', t.attempt_count
    );
END;
$function$
