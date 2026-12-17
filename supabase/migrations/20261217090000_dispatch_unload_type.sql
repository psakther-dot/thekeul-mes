-- 배차출고 도착 구분(2026-12-17, 사용자 요청: 하차시간 입력 전에 당착 / 야상을 고르게)
--   당착 = 당일 도착, 야상 = 야간 상차(전날 밤 실어 다음 날 하차)
-- dispatch_requests에 칸 하나(unload_type)를 더하고, 출고요청 등록 함수가 그 값을 받게 한다.
-- 예전 출고요청은 빈 값(null) 그대로. 택배·화물은 저장하지 않음. 다른 표·데이터 변경 없음.

alter table public.dispatch_requests add column if not exists unload_type text;
alter table public.dispatch_requests drop constraint if exists dispatch_requests_unload_type_check;
alter table public.dispatch_requests add constraint dispatch_requests_unload_type_check check (unload_type is null or unload_type in ('당착','야상'));

-- 같은 이름 함수가 두 개 생기면 화면에서 부를 때 헷갈리므로 예전 것(인자 7개)을 지우고 인자 8개짜리로 다시 만든다.
-- 내용은 20261204000000_prod_schema.sql의 create_dispatch_request와 같고, p_unload_type 처리만 더함.
drop function if exists public.create_dispatch_request(text, text, text, timestamp with time zone, text, text, jsonb);

create or replace function public.create_dispatch_request(p_method text, p_parcel_type text, p_address text, p_unload_at timestamp with time zone, p_sender_info text, p_recipient_info text, p_items jsonb, p_unload_type text default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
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
 IF p_method='vehicle' AND p_unload_type IS NOT NULL AND p_unload_type NOT IN ('당착','야상') THEN
  RAISE EXCEPTION '도착 구분은 당착 또는 야상만 고를 수 있습니다'; END IF;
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
 INSERT INTO public.dispatch_requests(created_by,method,parcel_type,address,unload_at,unload_type,sender_info,recipient_info)
 VALUES(v_user,p_method,CASE WHEN p_method='parcel' THEN p_parcel_type ELSE NULL END,
 trim(p_address),CASE WHEN p_method='vehicle' THEN p_unload_at ELSE NULL END,
 CASE WHEN p_method='vehicle' THEN p_unload_type ELSE NULL END,
 CASE WHEN p_method='parcel' THEN p_sender_info ELSE NULL END,
 CASE WHEN p_method='parcel' THEN p_recipient_info ELSE NULL END) RETURNING id INTO v_req;
 INSERT INTO public.dispatch_request_items(request_id,line_id,qty)
 SELECT v_req,(x->>'line_id')::uuid,(x->>'qty')::numeric FROM jsonb_array_elements(p_items) AS x;
 RETURN v_req;
END;
$$;
revoke all on function public.create_dispatch_request(text, text, text, timestamp with time zone, text, text, jsonb, text) from public, anon;
grant execute on function public.create_dispatch_request(text, text, text, timestamp with time zone, text, text, jsonb, text) to authenticated;
