-- 생산공정 개선 4단계: 공정 순서 흐름 검사(2026-12-13, docs/생산공정개선-분석.md)
-- 품목의 공정 순서(line_stages.sort_order) 기준으로
--  - 실적 등록: 이 공정 완료수량이 바로 앞 공정 완료수량을 넘을 수 없다(앞 공정이 30개 끝냈으면 다음 공정도 30개까지 → 부분수량 넘기기)
--  - 실적 취소: 이 공정 완료수량이 바로 다음 공정 완료수량보다 적어질 수 없다(다음 공정부터 취소)
-- 첫 공정은 제한 없음. 수량은 실적 − 취소(순실적). 기존 실적은 바꾸지 않는다.
-- record_production·correct_production(기존 정의 그대로 + 검사 한 줄)에 넣으므로 record_production_by 등 모든 경로에 적용된다.

create or replace function public.mes_stage_net(p_line_id uuid, p_stage text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce((select sum(qty) from public.production_entries where line_id=p_line_id and stage=p_stage),0)
       - coalesce((select sum(qty) from public.production_corrections where line_id=p_line_id and stage=p_stage),0)
$$;

-- p_delta > 0: 등록 수량, p_delta < 0: 취소 수량(음수)
create or replace function public.check_mes_stage_flow(p_line_id uuid, p_stage text, p_delta numeric) returns void
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  my_order integer;
  other text;
  mine numeric;
  v numeric;
  fmt constant text := 'FM999999990.###';
begin
  select sort_order into my_order from public.line_stages where line_id=p_line_id and stage=p_stage;
  if my_order is null then return; end if;
  mine := public.mes_stage_net(p_line_id, p_stage);
  if p_delta > 0 then
    select stage into other from public.line_stages where line_id=p_line_id and sort_order<my_order order by sort_order desc limit 1;
    if other is null then return; end if;
    v := public.mes_stage_net(p_line_id, other);
    if mine + p_delta > v + 1e-9 then
      raise exception '앞 공정(%)이 완료한 수량 %까지만 완료할 수 있습니다(지금 % 완료, 더 가능한 수량 %).',
        coalesce((select name from public.mes_processes where code=other),other), trim(to_char(v,fmt)), trim(to_char(mine,fmt)), trim(to_char(greatest(v-mine,0),fmt));
    end if;
  else
    select stage into other from public.line_stages where line_id=p_line_id and sort_order>my_order order by sort_order limit 1;
    if other is null then return; end if;
    v := public.mes_stage_net(p_line_id, other);
    if mine + p_delta < v - 1e-9 then
      raise exception '다음 공정(%)이 이미 % 완료해서 그보다 적게 취소할 수 없습니다. 다음 공정 실적을 먼저 취소하세요.',
        coalesce((select name from public.mes_processes where code=other),other), trim(to_char(v,fmt));
    end if;
  end if;
end $$;

revoke all on function public.mes_stage_net(uuid, text) from public, anon;
revoke all on function public.check_mes_stage_flow(uuid, text, numeric) from public, anon;
grant execute on function public.mes_stage_net(uuid, text) to authenticated;
grant execute on function public.check_mes_stage_flow(uuid, text, numeric) to authenticated;

create or replace function public.record_production(p_line_id uuid, p_stage text, p_qty numeric) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid; v_plan numeric; v_done numeric; v_cancelled numeric;
begin
 if not public.can_write_stage(p_stage) then raise exception 'No stage permission'; end if;
 if p_qty is null or p_qty<=0 then raise exception 'Quantity must be positive'; end if;
 select l.order_qty/l.factor into v_plan from public.order_lines l
 join public.line_stages s on s.line_id=l.id and s.stage=p_stage
 where l.id=p_line_id for update of l;
 if v_plan is null then raise exception 'Stage not assigned'; end if;
 select coalesce(sum(qty),0) into v_done from public.production_entries where line_id=p_line_id and stage=p_stage;
 select coalesce(sum(qty),0) into v_cancelled from public.production_corrections where line_id=p_line_id and stage=p_stage;
 if v_done-v_cancelled+p_qty>v_plan then raise exception 'Quantity exceeds plan'; end if;
 -- 4단계: 앞 공정이 완료한 수량까지만(부분수량은 그만큼 다음 공정으로 넘어감)
 perform public.check_mes_stage_flow(p_line_id,p_stage,p_qty);
 insert into public.production_entries(line_id,stage,qty,created_by)
 values(p_line_id,p_stage,p_qty,auth.uid()) returning id into v_id;
 return v_id;
end $$;


--
-- Name: recover_ecount_transmission(uuid, uuid, integer, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.recover_ecount_transmission(p_order_id uuid, p_user_id uuid, p_attempt_count integer, p_new_status text, p_slip_nos jsonb, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    t public.mes_ecount_transmissions;
    old_status text;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE user_id = p_user_id
        AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Access denied';
    END IF;

    IF p_new_status IS NULL
       OR p_new_status NOT IN ('success', 'failed') THEN
        RAISE EXCEPTION 'Invalid recovery status';
    END IF;

    IF length(btrim(COALESCE(p_reason, ''))) < 10 THEN
        RAISE EXCEPTION 'Recovery reason required';
    END IF;

    IF p_new_status = 'success' THEN
        IF jsonb_typeof(p_slip_nos)
           IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Slip number required';
        END IF;

        IF jsonb_array_length(p_slip_nos) <> 1 THEN
            RAISE EXCEPTION 'One slip number required';
        END IF;

        IF jsonb_typeof(p_slip_nos->0)
           IS DISTINCT FROM 'string'
           OR btrim(p_slip_nos->>0) = '' THEN
            RAISE EXCEPTION 'Invalid slip number';
        END IF;
    ELSE
        IF p_slip_nos IS NOT NULL THEN
            RAISE EXCEPTION 'Failed recovery cannot have slip numbers';
        END IF;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_order_id::text, 0)
    );

    SELECT * INTO t
    FROM public.mes_ecount_transmissions
    WHERE order_id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transmission not found';
    END IF;

    IF t.environment <> 'test' THEN
        RAISE EXCEPTION 'Environment mismatch';
    END IF;

    IF t.status NOT IN ('sending', 'unknown') THEN
        RAISE EXCEPTION 'Recovery not allowed';
    END IF;

    IF t.attempt_count IS DISTINCT FROM p_attempt_count THEN
        RAISE EXCEPTION 'Attempt changed; reload first';
    END IF;

    IF t.status = 'sending'
       AND t.updated_at > NOW() - INTERVAL '10 minutes' THEN
        RAISE EXCEPTION 'Transmission may still be active';
    END IF;

    
        -- RECOVERY_GUARD_V63

        IF t.status = 'sending'
           AND p_new_status = 'failed' THEN
            RAISE EXCEPTION
                'Active transmission cannot be unlocked';
        END IF;

        IF t.status = 'unknown'
           AND p_new_status = 'failed' THEN

            IF t.updated_at >
               NOW() - INTERVAL '15 minutes' THEN
                RAISE EXCEPTION
                    'Recovery waiting period not completed';
            END IF;

            IF t.slip_nos IS NOT NULL
               AND t.slip_nos <> '[]'::jsonb
               AND t.slip_nos <> 'null'::jsonb THEN
                RAISE EXCEPTION
                    'Existing slip numbers require reconciliation';
            END IF;

        END IF;

        old_status := t.status;
        

    UPDATE public.mes_ecount_transmissions
    SET
        status = p_new_status,
        slip_nos = p_slip_nos,
        error_message = CASE
            WHEN p_new_status = 'failed'
            THEN left(p_reason, 2000)
            ELSE NULL
        END,
        sent_at = CASE
            WHEN p_new_status = 'success' THEN NOW()
            ELSE NULL
        END,
        updated_at = NOW()
    WHERE order_id = p_order_id
    RETURNING * INTO t;

    INSERT INTO public.mes_ecount_recovery_logs (
        order_id,
        order_no,
        environment,
        attempt_count,
        previous_status,
        new_status,
        slip_nos,
        reason,
        recovered_by
    )
    VALUES (
        t.order_id,
        t.order_no,
        t.environment,
        t.attempt_count,
        old_status,
        p_new_status,
        p_slip_nos,
        p_reason,
        p_user_id
    );

    RETURN jsonb_build_object(
        'order_id', t.order_id,
        'order_no', t.order_no,
        'status', t.status,
        'slip_nos', t.slip_nos,
        'attempt_count', t.attempt_count
    );
END;
$$;

create or replace function public.correct_production(p_line_id uuid, p_stage text, p_qty numeric, p_reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
  v_original numeric;
  v_corrected numeric;
  v_plan numeric;
begin
  if auth.uid() is null or not public.can_write_stage(p_stage) then
    raise exception '해당 공정의 실적을 수정할 권한이 없습니다.';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty, 3) then
    raise exception '취소수량은 0보다 큰 소수 셋째 자리 이하의 숫자여야 합니다.';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 2 and 500 then
    raise exception '취소 사유를 2자 이상 입력하세요.';
  end if;
  -- 원래 등록 RPC와 같은 행을 잠가 동시 등록/취소 충돌을 방지
  select l.order_qty / nullif(l.factor, 0) into v_plan
  from public.order_lines l
  join public.line_stages s on s.line_id = l.id and s.stage = p_stage
  where l.id = p_line_id for update of l;
  if v_plan is null then raise exception '해당 품목의 공정이 존재하지 않습니다.'; end if;
  select coalesce(sum(qty),0) into v_original
  from public.production_entries where line_id = p_line_id and stage = p_stage;
  select coalesce(sum(qty),0) into v_corrected
  from public.production_corrections where line_id = p_line_id and stage = p_stage;
  if p_qty > v_original - v_corrected then
    raise exception '취소수량이 현재 완료수량을 초과합니다.';
  end if;
  -- 4단계: 다음 공정이 이미 완료한 수량보다 적게 만들 수 없음(다음 공정부터 취소)
  perform public.check_mes_stage_flow(p_line_id,p_stage,-p_qty);
  insert into public.production_corrections(line_id,stage,qty,reason,created_by)
  values(p_line_id,p_stage,p_qty,btrim(p_reason),auth.uid()) returning id into v_id;
  return v_id;
end $$;


--
-- Name: create_dispatch_request(text, text, text, timestamp with time zone, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_dispatch_request(p_method text, p_parcel_type text, p_address text, p_unload_at timestamp with time zone, p_sender_info text, p_recipient_info text, p_items jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE v_user uuid := auth.uid(); v_role text; v_req uuid; v_item jsonb;
 v_line uuid; v_qty numeric; v_total numeric; v_already numeric; v_order uuid;
BEGIN
 IF v_user IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다'; END IF;
 SELECT role INTO v_role FROM public.profiles WHERE user_id=v_user;
 IF v_role IS NULL OR v_role NOT IN ('admin','sales') THEN RAISE EXCEPTION '출고요청 권한이 없습니다'; END IF;
 IF p_method NOT IN ('vehicle','parcel') OR p_address IS NULL OR length(trim(p_address))=0 THEN
  RAISE EXCEPTION '배송방식과 주소를 확인하세요'; END IF;
 IF (p_method='vehicle' AND p_unload_at IS NULL) OR
    (p_method='parcel' AND (p_parcel_type IS NULL OR p_parcel_type NOT IN ('현불택배','착불택배','현불화물','착불화물') OR length(trim(coalesce(p_sender_info,'')))=0 OR length(trim(coalesce(p_recipient_info,'')))=0)) THEN
  RAISE EXCEPTION '배송 세부정보를 확인하세요'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)=0 OR jsonb_array_length(p_items)>200 THEN
  RAISE EXCEPTION '품목은 1~200개를 선택하세요'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(p_items)) <>
    (SELECT count(DISTINCT x->>'line_id') FROM jsonb_array_elements(p_items) AS x) THEN
  RAISE EXCEPTION '중복 품목이 포함되었습니다'; END IF;
 -- 요청에 포함된 발주서를 잠가 동시 출고요청 시 초과 접수 방지
 FOR v_order IN
  SELECT DISTINCT l.order_id FROM public.order_lines l
   JOIN jsonb_array_elements(p_items) AS x ON l.id=(x->>'line_id')::uuid ORDER BY l.order_id
 LOOP
  PERFORM 1 FROM public.orders WHERE id=v_order FOR UPDATE;
 END LOOP;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  v_line := (v_item->>'line_id')::uuid; v_qty := (v_item->>'qty')::numeric;
  SELECT order_qty INTO v_total FROM public.order_lines WHERE id=v_line;
  IF NOT FOUND OR v_qty IS NULL OR v_qty<=0 THEN RAISE EXCEPTION '품목 또는 수량이 잘못되었습니다'; END IF;
  SELECT coalesce(sum(i.qty),0) INTO v_already FROM public.dispatch_request_items i
   JOIN public.dispatch_requests r ON r.id=i.request_id
   WHERE i.line_id=v_line AND r.status<>'cancelled';
  IF v_already+v_qty>v_total THEN RAISE EXCEPTION '출고요청 수량이 발주수량을 초과했습니다 (품목: %)',v_line; END IF;
 END LOOP;
 INSERT INTO public.dispatch_requests(created_by,method,parcel_type,address,unload_at,sender_info,recipient_info)
 VALUES(v_user,p_method,CASE WHEN p_method='parcel' THEN p_parcel_type ELSE NULL END,
 trim(p_address),CASE WHEN p_method='vehicle' THEN p_unload_at ELSE NULL END,
 CASE WHEN p_method='parcel' THEN p_sender_info ELSE NULL END,
 CASE WHEN p_method='parcel' THEN p_recipient_info ELSE NULL END) RETURNING id INTO v_req;
 INSERT INTO public.dispatch_request_items(request_id,line_id,qty)
 SELECT v_req,(x->>'line_id')::uuid,(x->>'qty')::numeric FROM jsonb_array_elements(p_items) AS x;
 RETURN v_req;
END;
$$;
