-- 운영 DB 반영 묶음 (2026-12-13). supabase/migrations 의 아래 53개 파일을 순서대로 이어 붙인 것(내용 수정 없음. 단 save_once 안의 begin/commit 두 줄은 한 묶음이 중간에 확정되지 않게 뺌).
-- 실행은 apply-prod.ps1 로 한다: psql --single-transaction 으로 전부 성공하거나 전부 취소된다.
-- 전제: 2026-12-06 묶음(작업대기·생산일보 등)이 이미 반영된 운영 DB.
-- 대상: 운영 Supabase. 테스트 DB 또는 이미 반영된 DB에서는 아래 안전장치가 멈춘다.
--   20261208090000_production_daily_net
--   20261210090000_ecount_order_import
--   20261213100000_match_ecount_products
--   20261213120000_admin_delete_orders
--   20261213140000_process_master
--   20261213150000_process_subdivide
--   20261213160000_workstations
--   20261213170000_stage_flow
--   20261213180000_outsource_moves
--   20261214090000_none_reason_read (2026-12-14 추가)
--   20261214100000_line_ready (2026-12-14 추가)
--   20261214110000_line_done_all (2026-12-14 추가: 공정 등록 폐지, 완료 체크 전체 품목)
--   20261215090000_order_draft (2026-12-15: 발주서 임시저장)
--   20261215120000_nav_order (2026-12-15: 왼쪽 메뉴 순서)
--   20261215130000_dispatch_marks_done (2026-12-15: 출고완료 → 품목 완료 자동 연동)
--   20261216090000_order_cancel (2026-12-16: 작업지시된 발주서 발주 취소, 취소·수정 알림)
--   20261216120000_finish_moves (2026-12-16: 후처리 관리)
--   20261217090000_dispatch_unload_type (2026-12-22 추가: 출고요청 당착/야상)
--   20261218090000_stock (2026-12-22 추가: 재고관리)
--   20261218120000_stock_item_code (2026-12-22 추가: 재고 품목 = 이카운트 품목코드)
--   20261218150000_stock_product_toggle (2026-12-22 추가: 품목관리 재고 사용 켜기)
--   20261221090000_stock_product_bulk (2026-12-22 추가: 품목관리 한꺼번에 켜기)
--   20261221120000_order_stock_view (2026-12-22 추가: 발주서 조회 재고 칸)
--   20261221150000_stock_no_auto_ready (2026-12-22 추가: 전량 재고도 출하 완료 체크 전엔 미완료)
--   20261221170000_order_date_view (2026-12-22 추가: 발주서 조회 발주일자)
--   20261222090000_purchase_request (2026-12-22 추가: 구매요청·구매 메뉴)
--   20261222100000_stock_product_category (2026-12-22 추가: 품목관리 대분류·재질)
--   20261222120000_purchase_order (2026-12-22 추가: 구매발주서)
--   20261222150000_purchase_unreceive (2026-12-22 추가: 구매 입고 되돌리기)
--   20261223090000_purchase_edit (2027-01-03 추가: 구매 고치기·삭제)
--   20261223120000_purchase_over_receive (2027-01-03 추가: 구매 초과 입고)
--   20261223150000_purchase_more (2027-01-03 추가: 구매 추가 기능)
--   20261223180000_dispatch_more (2027-01-03 추가: 출하 추가 기능)
--   20261227090000_finish_defects (2027-01-03 추가: 후처리 불량·제외)
--   20261227093000_user_accounts (2027-01-03 추가: 사용자계정 관리·권한)
--   20261227150000_order_manager (2027-01-03 추가: 당사 담당자 필터)
--   20261227180000_purchase_outsource (2027-01-03 추가: 제작외주 구매요청)
--   20261227210000_sales_handoff (2027-01-03 추가: 판매대기)
--   20261227230000_order_price_fill (2027-01-03 추가: 단가 채우기)
--   20261228090000_unissued_order_prices (2027-01-03 추가: 작업지시 전 단가)
--   20261228120000_unissued_order_edit (2027-01-03 추가: 작업지시 전 수정)
--   20261228150000_instruct_keep_header (2027-01-03 추가: 작업지시 때 머리글 유지)
--   20261228180000_dispatch_unconfirm (2027-01-03 추가: 출고 확정 취소)
--   20261229090000_direct_ship (2027-01-03 추가: 바로 출고)
--   20261229120000_direct_ship_info (2027-01-03 추가: 바로 출고 정보 입력)
--   20261229150000_sales_price_input (2027-01-03 추가: 판매대기 단가 입력)
--   20261229180000_dispatch_methods (2027-01-03 추가: 출고방식 추가)
--   20270102090000_company_seal (2027-01-03 추가: 회사 도장)
--   20270102120000_weather_cache (2027-01-03 추가: 공장 날씨)
--   20270102150000_alarm_tasks (2027-01-03 추가: MES 알림·업무요청)
--   20270102180000_save_once (2027-01-03 추가: 중복 저장 막기)
--   20270103090000_stock_kiosk (2027-01-03 추가: 폰 재고 넣기)
--   20270103120000_web_push (2027-01-03 추가: 푸시 알림)

do $guard$
begin
  if exists(select from auth.users where email='admin@local.test') then
    raise exception '테스트 DB입니다(admin@local.test 있음). 운영 DB 주소인지 확인하세요.';
  end if;
  if to_regclass('public.mes_work_plans') is null then
    raise exception '2026-12-06 묶음이 반영되지 않은 DB입니다. 먼저 확인하세요.';
  end if;
  if to_regclass('public.mes_processes') is not null or to_regclass('public.mes_outsource_moves') is not null
     or to_regclass('public.mes_stock_items') is not null or to_regclass('public.mes_purchase_requests') is not null then
    raise exception '이미 반영된 DB입니다. 다시 실행하지 마세요.';
  end if;
end $guard$;

-- ===================== 20261208090000_production_daily_net.sql =====================
-- 생산일보: 실적 취소를 따로 보여주지 않고, 등록한 사람의 최종 결과(등록 − 취소)만 돌려준다.
-- 취소는 같은 품목·공정에서 그 취소보다 먼저 등록된 실적 중 가장 최근 것부터 차감한다(오기입은 보통 방금 등록한 것).
-- 다 취소된 등록은 빠진다. 날짜·작업자는 원래 등록 기준. 취소 기록(production_corrections) 자체는 그대로 남는다.
-- 반환 모양은 20261206190000_production_daily.sql과 같음(kind는 항상 'entry', qty는 차감 후 수량). 읽기 전용.

create or replace function public.list_production_daily(p_from date, p_to date) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
  t_from timestamptz;
  t_to timestamptz;
  net jsonb := '{}'::jsonb;
  cur_key text := null;
  ids uuid[] := '{}';
  qs numeric[] := '{}';
  ev record;
  rem numeric;
  cut numeric;
  i int;
begin
  if auth.uid() is null or not public.can_read() then raise exception '생산일보 조회 권한이 없습니다.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception '조회 기간을 확인하세요.'; end if;
  if p_to - p_from > 62 then raise exception '조회 기간은 최대 2개월입니다.'; end if;
  t_from := (p_from::timestamp) at time zone 'Asia/Seoul';
  t_to := ((p_to + 1)::timestamp) at time zone 'Asia/Seoul';

  -- 기간 안에 등록이 있고 취소 기록도 있는 품목·공정만 시간순으로 다시 계산한다.
  for ev in
    select x.line_id, x.stage, x.kind, x.id, x.qty
    from (
      select e.line_id, e.stage, 'entry'::text as kind, e.id, e.qty, e.created_at as at from public.production_entries e
      union all
      select c.line_id, c.stage, 'correction', c.id, c.qty, c.created_at from public.production_corrections c
    ) x
    where exists (select 1 from public.production_corrections c2 where c2.line_id = x.line_id and c2.stage = x.stage)
      and exists (select 1 from public.production_entries e2 where e2.line_id = x.line_id and e2.stage = x.stage
                    and e2.created_at >= t_from and e2.created_at < t_to)
    order by x.line_id, x.stage, x.at, (x.kind = 'correction'), x.id
  loop
    if cur_key is distinct from ev.line_id::text || '|' || ev.stage then
      for i in 1 .. coalesce(array_length(ids, 1), 0) loop
        net := net || jsonb_build_object(ids[i]::text, qs[i]);
      end loop;
      cur_key := ev.line_id::text || '|' || ev.stage;
      ids := '{}'; qs := '{}';
    end if;
    if ev.kind = 'entry' then
      ids := ids || ev.id; qs := qs || ev.qty;
    else
      rem := ev.qty;
      i := array_length(ids, 1);
      while rem > 0 and i is not null and i >= 1 loop
        if qs[i] > 0 then
          cut := least(qs[i], rem);
          qs[i] := qs[i] - cut;
          rem := rem - cut;
        end if;
        i := i - 1;
      end loop;
    end if;
  end loop;
  for i in 1 .. coalesce(array_length(ids, 1), 0) loop
    net := net || jsonb_build_object(ids[i]::text, qs[i]);
  end loop;

  select coalesce(jsonb_agg(row_data order by at), '[]'::jsonb) into result
  from (
    select x.at, jsonb_build_object(
      'kind', 'entry', 'id', x.id, 'at', x.at, 'stage', x.stage, 'qty', x.qty, 'reason', null,
      'worker', coalesce(nullif(p.display_name,''), '이름 없음'),
      'order_id', o.id, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'line_no', l.line_no, 'item_name', l.item_name, 'spec', l.spec, 'unit', l.production_unit
    ) as row_data
    from (
      select e.id, e.created_at as at, e.stage, coalesce((net ->> e.id::text)::numeric, e.qty) as qty, e.line_id, e.created_by
        from public.production_entries e where e.created_at >= t_from and e.created_at < t_to
    ) x
    join public.order_lines l on l.id = x.line_id
    join public.orders o on o.id = l.order_id
    left join public.profiles p on p.user_id = x.created_by
    where x.qty > 0
  ) q;
  return result;
end;
$$;

revoke all on function public.list_production_daily(date, date) from public, anon;
grant execute on function public.list_production_daily(date, date) to authenticated;

-- ===================== 20261210090000_ecount_order_import.sql =====================
-- 발주서 등록(이카운트 주문 가져오기)
-- 이카운트에 이미 등록된 주문(주문수정 화면 내용)을 MES 발주서(mes_sales_orders)로 등록한다.
-- 등록 후 흐름은 주문서 입력과 같다: 발주서 조회(작업지시 전) → 작업대기 → 작업지시.
-- 이카운트 중복 등록 방지:
--   1) 같은 이카운트 주문NO는 한 번만 가져온다(mes_ecount_imports.ecount_no unique). 같은 발주번호(MES·작업지시서)도 막는다.
--   2) 가져온 발주서는 mes_ecount_transmissions에 status 'success'(slip_nos=이카운트 주문NO)로 기록해,
--      기존 이카운트 전송(begin_ecount_transmission)이 'Transmission blocked: success'로 거부하게 한다.
--      이 함수는 이카운트로 아무것도 보내지 않는다.
-- 권한: 작업대기와 같다(관리자·생산관리·영업, can_plan_work).

create table if not exists public.mes_ecount_imports (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    ecount_no text not null unique,
    po_no text not null,
    imported_by uuid not null references auth.users(id),
    imported_at timestamp with time zone not null default now()
);
alter table public.mes_ecount_imports enable row level security;
drop policy if exists mes_ecount_imports_read on public.mes_ecount_imports;
create policy mes_ecount_imports_read on public.mes_ecount_imports for select to authenticated using (public.can_plan_work());
revoke all on public.mes_ecount_imports from anon, authenticated;
grant select on public.mes_ecount_imports to authenticated;

-- p_header: {date, due, customer, customerCode, ourContact, customerContact, purchase, warehouse, number(이카운트 주문NO),
--            remark, project, projectCode, po(발주번호), freight, confidential, address, special}
-- p_lines: [{code, name, spec, thickness, weight, unit(M/EA/SET), qty, price, due, note}]
-- 반환: {id, order_no}
create or replace function public.import_ecount_sales_order(p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_ecount text;
  v_po text;
  new_id uuid := gen_random_uuid();
  dup text;
  item jsonb;
  i integer;
  clean jsonb := '[]'::jsonb;
  q numeric;
  p numeric;
  u text;
begin
  if actor is null or not public.can_plan_work() then raise exception '발주서 등록 권한이 없습니다.'; end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' then raise exception '잘못된 요청입니다.'; end if;
  v_ecount := btrim(coalesce(p_header->>'number',''));
  v_po := btrim(coalesce(p_header->>'po',''));
  if v_ecount = '' then raise exception '이카운트 주문NO가 없습니다.'; end if;
  if v_po = '' then raise exception '발주번호가 없습니다.'; end if;
  if length(v_ecount) > 50 or length(v_po) > 50 then raise exception '주문NO·발주번호가 너무 깁니다.'; end if;
  if btrim(coalesce(p_header->>'customer','')) = '' then raise exception '거래처가 없습니다.'; end if;
  if coalesce(p_header->>'due','') <> '' and (p_header->>'due') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식(YYYY-MM-DD)을 확인하세요.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 1000 then raise exception '품목이 없습니다.'; end if;

  -- 같은 주문을 동시에 두 번 누르는 경우 대비
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ecount-import:'||v_ecount,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ecount-import-po:'||v_po,0));

  select coalesce(s.order_no, '') into dup from public.mes_ecount_imports m join public.mes_sales_orders s on s.id=m.sales_order_id where m.ecount_no=v_ecount;
  if found then raise exception '이미 등록된 이카운트 주문입니다(주문NO %, MES 발주번호 %).', v_ecount, dup; end if;
  if exists(select from public.mes_sales_orders where order_no=v_po or header->>'number'=v_ecount or header->>'po'=v_po) then
    raise exception '같은 발주번호(%) 또는 주문NO(%)의 발주서가 이미 MES에 있습니다.', v_po, v_ecount;
  end if;
  if exists(select from public.orders where order_no=v_po) then raise exception '같은 발주번호(%)의 작업지시서가 이미 있습니다.', v_po; end if;
  if exists(select from public.mes_ecount_transmissions where order_no=v_po) then raise exception '같은 발주번호(%)의 이카운트 전송 기록이 있습니다.', v_po; end if;

  for i in 0..jsonb_array_length(p_lines)-1 loop
    item := p_lines->i;
    if jsonb_typeof(item) is distinct from 'object' then raise exception '%번 품목 형식 오류', i+1; end if;
    if btrim(coalesce(item->>'name','')) = '' then raise exception '%번 품목: 품목명이 없습니다.', i+1; end if;
    u := upper(btrim(coalesce(item->>'unit','')));
    if u not in ('M','EA','SET') then raise exception '%번 품목: 단위는 M·EA·SET만 됩니다(지금 "%").', i+1, coalesce(item->>'unit',''); end if;
    begin
      q := nullif(btrim(coalesce(item->>'qty','')),'')::numeric;
      p := coalesce(nullif(btrim(coalesce(item->>'price','')),'')::numeric, 0);
    exception when others then raise exception '%번 품목: 수량·단가는 숫자로 입력하세요.', i+1;
    end;
    if q is null or q <= 0 or q >= 1000000000 then raise exception '%번 품목: 수량을 확인하세요.', i+1; end if;
    if p < 0 or p >= 1000000000000 then raise exception '%번 품목: 단가를 확인하세요.', i+1; end if;
    clean := clean || jsonb_build_object(
      'code', btrim(coalesce(item->>'code','')), 'name', btrim(item->>'name'), 'spec', btrim(coalesce(item->>'spec','')),
      'thickness', btrim(coalesce(item->>'thickness','')), 'weight', btrim(coalesce(item->>'weight','')),
      'unit', u, 'qty', q::text, 'price', p::text, 'due', btrim(coalesce(item->>'due','')), 'note', btrim(coalesce(item->>'note','')));
  end loop;

  insert into public.mes_sales_orders(id, order_no, header, lines)
    values(new_id, v_po, p_header || jsonb_build_object('number', v_ecount, 'po', v_po, 'source', 'ecount_import'), clean);
  insert into public.mes_ecount_imports(sales_order_id, ecount_no, po_no, imported_by) values(new_id, v_ecount, v_po, actor);
  -- 이카운트에 이미 있는 주문이라 MES에서 다시 보내지 않도록 '전송 완료'로 막아 둔다(실제 전송 아님).
  insert into public.mes_ecount_transmissions(order_id, order_no, status, environment, slip_nos, error_message, attempt_count, order_revision, requested_by, sent_at, updated_at)
    values(new_id, v_po, 'success', 'production', jsonb_build_array(v_ecount), '이카운트 등록건 가져오기(발주서 등록) - MES에서 전송 금지', 0, 1, actor, now(), now());
  return jsonb_build_object('id', new_id, 'order_no', v_po);
end;
$$;

revoke all on function public.import_ecount_sales_order(jsonb, jsonb) from public, anon;
grant execute on function public.import_ecount_sales_order(jsonb, jsonb) to authenticated;

-- ===================== 20261213100000_match_ecount_products.sql =====================
-- 발주서 등록: 캡처 글자 인식(OCR)으로 읽은 품목을 이카운트 품목 목록(ecount_products)과 맞춰 보기
-- 글자 인식은 품목코드의 점이 빠지거나(CDB4.5 → CDB45) 비슷한 글자로 읽는(I4 → K, 0 → O) 경우가 있다.
-- 줄마다 읽은 품목코드·품목명·규격을 받아, 비슷한 품목 후보를 돌려준다(최종 선택은 화면에서).
-- 읽기 전용(조회만). 권한: 품목 목록을 읽을 수 있는 로그인 사용자(ecount_products 읽기 정책과 같음).
-- p_items: [{code, name, spec}] (최대 200줄)
-- 반환: [{i(줄 번호, 0부터), cands:[{prod_cd, prod_des, size_des, unit, code_sim, name_sim, spec_sim}]}]
--   후보: 품목코드가 똑같은 것(있으면 그것만), 코드가 비슷한 것(글자 조각 비교), 점을 빼면 같은 것, 품목명·규격이 같은 것, (코드가 없으면) 품목명이 같거나 비슷한 것. 줄마다 최대 12개(코드가 없으면 30개).

create or replace function public.match_ecount_products(p_items jsonb) returns jsonb
    language plpgsql
    set search_path to ''
    as $$
declare
  res jsonb := '[]'::jsonb;
  item jsonb;
  i integer := -1;
  c text;
  n text;
  s text;
  nq text;  -- 품목명에서 띄어쓰기를 뺀 것(PDF의 "ELBO W (O UT)" 같은 가짜 띄어쓰기에 흔들리지 않게 비교)
  cands jsonb;
  exact boolean;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  -- 비슷한 코드 기준(글자 조각 일치율)을 기본 0.3에서 0.2로 낮춘다(이 요청 안에서만).
  perform pg_catalog.set_config('pg_trgm.similarity_threshold', '0.2', true);
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 200 then raise exception '잘못된 요청입니다.'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    i := i + 1;
    c := lower(left(regexp_replace(coalesce(item->>'code',''), '\s', '', 'g'), 40));
    n := left(btrim(coalesce(item->>'name','')), 100);
    s := left(btrim(coalesce(item->>'spec','')), 100);
    if c = '' and n = '' then continue; end if;
    nq := replace(n, ' ', '');
    -- 코드가 똑같은 품목이 있으면 그것만 후보로(비슷한 코드 찾기는 느려서 건너뜀)
    exact := c <> '' and exists(select 1 from public.ecount_products p where lower(p.prod_cd) = c);
    with hit as (
      -- 1) 코드가 똑같은 것
      (select p.id from public.ecount_products p where c <> '' and lower(p.prod_cd) = c limit 3)
      union
      -- 2) 코드가 비슷한 것(글자 조각 비교, 색인 사용)
      (select p.id from public.ecount_products p
        where not exact and length(c) >= 3 and lower(p.prod_cd) operator(public.%) c
        order by public.similarity(lower(p.prod_cd), c) desc limit 30)
      union
      -- 2-1) 점을 빼면 코드가 같은 것(글자 인식이 점을 자주 놓친다). 앞 3글자로 범위를 좁혀 빠르게.
      (select p.id from public.ecount_products p
        where not exact and length(c) >= 4 and position('.' in left(c,3)) = 0
          and lower(p.prod_cd) like replace(replace(replace(left(c,3),'\','\\'),'%','\%'),'_','\_') || '%'
          and replace(lower(p.prod_cd), '.', '') = replace(c, '.', '') limit 5)
      union
      -- 3) 품목명과 규격이 모두 같은 것(코드를 크게 잘못 읽었을 때)
      (select p.id from public.ecount_products p
        where not exact and n <> '' and s <> '' and p.prod_des = n and p.size_des = s limit 10)
      union
      -- 4) 코드 없이 품목명만 있을 때(주문서 PDF에는 품목코드가 없다): 품목명이 같은 것
      (select p.id from public.ecount_products p
        where c = '' and n <> '' and p.prod_des = n limit 10)
      union
      -- 4-1) 코드 없이 품목명만 있을 때: 품목명이 비슷한 것(앞 8글자 같음)(주문서에서 색상 등 이름을 바꿔 쓴 경우 → 화면에서 후보로만)
      (select p.id from public.ecount_products p
        --      전체를 비슷한 글자로 찾으면 너무 느려서(41만 개) 앞 8글자가 같은 품목 안에서만 고른다
        where c = '' and length(n) >= 8
          and p.prod_des like replace(replace(replace(left(n,8),'\','\\'),'%','\%'),'_','\_') || '%'
        order by public.similarity(replace(p.prod_des,' ',''), nq) + public.similarity(coalesce(p.size_des,''), s) * 1.5 desc limit 60)
    )
    select coalesce(jsonb_agg(x order by x.score desc), '[]'::jsonb) into cands from (
      select p.prod_cd, p.prod_des, p.size_des, p.unit,
             round(public.similarity(lower(p.prod_cd), c)::numeric, 3) as code_sim,
             round(public.similarity(replace(coalesce(p.prod_des,''),' ',''), nq)::numeric, 3) as name_sim,
             round(public.similarity(coalesce(p.size_des,''), s)::numeric, 3) as spec_sim,
             public.similarity(lower(p.prod_cd), c) * 2 + public.similarity(replace(coalesce(p.prod_des,''),' ',''), nq) + public.similarity(coalesce(p.size_des,''), s)
               + case when replace(lower(p.prod_cd), '.', '') = replace(c, '.', '') then 1 else 0 end as score
        from public.ecount_products p join hit on hit.id = p.id
       order by score desc limit (case when c = '' then 30 else 12 end)  -- 코드 없을 때는 화면에서 규격·두께·글자 차이로 다시 고르도록 넉넉히
    ) x;
    res := res || jsonb_build_array(jsonb_build_object('i', i, 'cands', (select coalesce(jsonb_agg(e - 'score'), '[]'::jsonb) from jsonb_array_elements(cands) e)));
  end loop;
  return res;
end;
$$;

revoke all on function public.match_ecount_products(jsonb) from public, anon;
grant execute on function public.match_ecount_products(jsonb) to authenticated;

-- ===================== 20261213120000_admin_delete_orders.sql =====================
-- 관리자 발주서 삭제: 발주서 조회·작업대기·작업지시서에서 고른 발주서를 관리자가 지운다(2026-12-13, 사용자 요청).
-- (같은 파일 아래쪽: 관리자 출고요청 삭제 admin_delete_dispatch_requests)
-- 한 발주서 = 주문서 원본(mes_sales_orders) + 작업지시서(orders, 작업지시된 경우) — 둘 다 함께 지운다.
-- 함께 지우는 것: 품목·공정·단가·첨부 기록(연쇄 삭제), 생산 실적·실적 취소, 공정 변경 요청, 출고 상태 이력,
--   작업대기·공정 지정·작업지시 기록, 이카운트 가져오기 기록, 이카운트 전송 기록, 삭제 요청.
-- 지우지 않는 것(막음): 출고요청이 걸린 발주서(다른 발주서와 묶였을 수 있음 — 출고요청을 먼저 취소), 재고 이동 기록,
--   첨부파일(저장소 파일이 남으므로 먼저 지움), 이카운트 전송 중·결과 확인 필요(sending·unknown).
-- 이카운트에는 아무것도 보내지 않는다(이카운트에 이미 들어간 주문은 이카운트에서 따로 지워야 함).
-- 지운 내용은 mes_order_deletion_audit에 통째로 남긴다(되살리기용 아님, 기록용).
-- 권한: 관리자(is_admin)만.

create table if not exists public.mes_order_deletion_audit (
    id uuid primary key default gen_random_uuid(),
    order_no text not null,
    sales_order_id uuid,
    production_order_id uuid,
    deleted_by uuid not null references auth.users(id),
    deleted_at timestamp with time zone not null default now(),
    snapshot jsonb not null
);
create index if not exists mes_order_deletion_audit_at_idx on public.mes_order_deletion_audit(deleted_at desc);
alter table public.mes_order_deletion_audit enable row level security;
drop policy if exists mes_order_deletion_audit_read on public.mes_order_deletion_audit;
create policy mes_order_deletion_audit_read on public.mes_order_deletion_audit for select to authenticated using (public.is_admin());
revoke all on public.mes_order_deletion_audit from anon, authenticated;
grant select on public.mes_order_deletion_audit to authenticated;

-- p_sales_ids: 주문서 원본 id(작업대기·작업지시 전 발주서), p_order_ids: 작업지시서 id(발주서 조회·작업지시서)
-- 결과: {"done":[발주번호], "failed":[{"order_no","reason"}]}
create or replace function public.admin_delete_mes_orders(p_sales_ids uuid[] default '{}', p_order_ids uuid[] default '{}') returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  pairs jsonb := '[]'::jsonb;
  pr jsonb;
  x uuid;
  sid uuid;
  oid uuid;
  s public.mes_sales_orders;
  o public.orders;
  label text;
  reason text;
  line_ids uuid[];
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.is_admin() then raise exception '발주서를 삭제할 권한이 없습니다(관리자만).'; end if;
  if coalesce(cardinality(p_sales_ids),0) + coalesce(cardinality(p_order_ids),0) not between 1 and 200 then raise exception '삭제할 발주서를 선택하세요(한 번에 200건까지).'; end if;

  -- 주문서 원본과 작업지시서를 짝지어 한 번씩만 처리
  foreach x in array coalesce(p_order_ids,'{}') loop
    sid := (select a.sales_order_id from public.mes_production_approvals a where a.production_order_id=x limit 1);
    pairs := pairs || jsonb_build_array(jsonb_build_object('s', sid, 'o', x));
  end loop;
  foreach x in array coalesce(p_sales_ids,'{}') loop
    if exists(select from jsonb_array_elements(pairs) e where e->>'s'=x::text) then continue; end if;
    oid := (select a.production_order_id from public.mes_production_approvals a where a.sales_order_id=x limit 1);
    if oid is not null and exists(select from jsonb_array_elements(pairs) e where e->>'o'=oid::text) then continue; end if;
    pairs := pairs || jsonb_build_array(jsonb_build_object('s', x, 'o', oid));
  end loop;

  -- 작업지시된 발주서의 잠금(guard_approved_production_order_changes)을 이 트랜잭션에서만 푼다(발주서 수정과 같은 허가 행)
  insert into public.mes_order_edit_permits(transaction_id) values(pg_catalog.pg_current_xact_id()) on conflict do nothing;

  for pr in select value from jsonb_array_elements(pairs) loop
    sid := nullif(pr->>'s','')::uuid;
    oid := nullif(pr->>'o','')::uuid;
    s := null; o := null;
    if sid is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(sid::text,0));
      select * into s from public.mes_sales_orders where id=sid for update;
    end if;
    if oid is not null then select * into o from public.orders where id=oid for update; end if;
    label := coalesce(o.order_no, s.order_no, coalesce(oid,sid)::text);
    if s.id is null and o.id is null then
      failed := failed || jsonb_build_object('order_no', label, 'reason', '발주서 없음(이미 삭제됨)'); continue;
    end if;
    line_ids := coalesce((select array_agg(l.id) from public.order_lines l where l.order_id=o.id), '{}');

    reason := case
      when exists(select from public.dispatch_request_items d where d.line_id = any(line_ids))
        or exists(select from public.dispatch_request_additions d where d.line_id = any(line_ids)) then '출고요청 있음(출고요청 내역에서 먼저 취소)'
      when exists(select from public.stock_movements m where m.line_id = any(line_ids)) then '재고 이동 기록 있음'
      when o.id is not null and exists(select from public.order_attachments t where t.order_id=o.id) then '첨부파일 있음(먼저 첨부파일 삭제)'
      when s.id is not null and exists(select from public.mes_ecount_transmissions t where t.order_id=s.id and t.status in ('sending','unknown')) then '이카운트 전송 중이거나 결과 확인 필요'
      else null end;
    if reason is not null then failed := failed || jsonb_build_object('order_no', label, 'reason', reason); continue; end if;

    begin
      insert into public.mes_order_deletion_audit(order_no, sales_order_id, production_order_id, deleted_by, snapshot)
      values(label, s.id, o.id, actor, jsonb_build_object(
        'sales_order', to_jsonb(s),
        'ecount_import', (select to_jsonb(i) from public.mes_ecount_imports i where i.sales_order_id=s.id),
        'ecount_transmissions', (select jsonb_agg(to_jsonb(t)) from public.mes_ecount_transmissions t where t.order_id=s.id),
        'approval', (select to_jsonb(a) from public.mes_production_approvals a where a.sales_order_id=s.id or a.production_order_id=o.id limit 1),
        'order', to_jsonb(o),
        'lines', (select jsonb_agg(to_jsonb(l)) from public.order_lines l where l.order_id=o.id),
        'stages', (select jsonb_agg(to_jsonb(g)) from public.line_stages g where g.line_id = any(line_ids)),
        'production_entries', (select jsonb_agg(to_jsonb(e)) from public.production_entries e where e.line_id = any(line_ids)),
        'production_corrections', (select jsonb_agg(to_jsonb(c)) from public.production_corrections c where c.line_id = any(line_ids))
      ));
      if o.id is not null then
        delete from public.production_entries where line_id = any(line_ids);
        delete from public.production_corrections where line_id = any(line_ids);
        delete from public.mes_production_changes where line_id = any(line_ids);
        delete from public.order_shipment_status_history where order_id=o.id;
        delete from public.mes_production_approvals where production_order_id=o.id;
        delete from public.orders where id=o.id;  -- 품목·공정·단가·작업 메모·수정 이력은 연쇄 삭제
      end if;
      if s.id is not null then
        delete from public.mes_ecount_transmissions where order_id=s.id;
        delete from public.mes_order_delete_requests where order_id=s.id;
        delete from public.mes_production_approvals where sales_order_id=s.id;
        delete from public.mes_sales_orders where id=s.id;  -- 이카운트 가져오기·작업대기·공정 지정 기록은 연쇄 삭제
      end if;
      done := done || to_jsonb(label);
    exception when others then
      failed := failed || jsonb_build_object('order_no', label, 'reason', '삭제 실패('||sqlerrm||')');
    end;
  end loop;

  delete from public.mes_order_edit_permits where transaction_id=pg_catalog.pg_current_xact_id();
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.admin_delete_mes_orders(uuid[], uuid[]) from public, anon;
grant execute on function public.admin_delete_mes_orders(uuid[], uuid[]) to authenticated;

-- 관리자 출고요청 삭제(출고요청 내역에서 여러 건 선택, 2026-12-13 사용자 요청).
-- 기존 manage_dispatch_request('delete')는 한 건씩·요청접수/반려/취소만 지운다. 이 함수는 관리자가 상태와 상관없이(진행중·출고완료 포함) 지운다.
-- 출고요청은 상태·이력만 있고 재고·출고완료(발주서 shipment_status)는 바꾸지 않으므로, 요청·품목·추가요청·상태 이력만 지운다.
-- 지운 내용은 기존 dispatch_request_deletion_audit에 남긴다(original_items = 품목 + 추가요청).
-- 결과: {"done":[번호], "failed":[{"order_no", "reason"}]} (번호 = 요청일시 순 표시 대신 요청 id 앞 8자리)
create or replace function public.admin_delete_dispatch_requests(p_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  rid uuid;
  r public.dispatch_requests;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.is_admin() then raise exception '출고요청을 삭제할 권한이 없습니다(관리자만).'; end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 200 then raise exception '삭제할 출고요청을 선택하세요(한 번에 200건까지).'; end if;
  foreach rid in array p_ids loop
    select * into r from public.dispatch_requests where id=rid for update;
    if not found then failed := failed || jsonb_build_object('order_no', left(rid::text,8), 'reason', '출고요청 없음(이미 삭제됨)'); continue; end if;
    begin
      insert into public.dispatch_request_deletion_audit(request_id, deleted_by, original_request, original_items)
      values(rid, actor, to_jsonb(r), jsonb_build_object(
        'items', coalesce((select jsonb_agg(to_jsonb(i)) from public.dispatch_request_items i where i.request_id=rid), '[]'::jsonb),
        'additions', coalesce((select jsonb_agg(to_jsonb(a)) from public.dispatch_request_additions a where a.request_id=rid), '[]'::jsonb),
        'history', coalesce((select jsonb_agg(to_jsonb(h)) from public.dispatch_status_history h where h.request_id=rid), '[]'::jsonb)));
      delete from public.dispatch_request_additions where request_id=rid;
      delete from public.dispatch_request_items where request_id=rid;
      delete from public.dispatch_requests where id=rid;  -- 상태 이력은 연쇄 삭제
      done := done || to_jsonb(left(rid::text,8));
    exception when others then
      failed := failed || jsonb_build_object('order_no', left(rid::text,8), 'reason', '삭제 실패('||sqlerrm||')');
    end;
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.admin_delete_dispatch_requests(uuid[]) from public, anon;
grant execute on function public.admin_delete_dispatch_requests(uuid[]) to authenticated;

-- ===================== 20261213140000_process_master.sql =====================
-- 생산공정 개선 1단계: 공정 마스터(2026-12-13, 사용자 요구서 "MES 생산공정 및 현장 작업관리 구조 개선", 분석은 docs/생산공정개선-분석.md)
-- 공정 종류를 코드·DB 제약에 6개로 고정하지 않고 mes_processes 표에서 관리한다.
--  - 기존 코드(cut 절단, bend 절곡, weld 용접, plate 도금, paint 도장, form 포밍)는 그대로 둔다. 기존 실적·공정 데이터는 바꾸지 않는다.
--  - 새 공정: shear 샤링·laser 레이저·nct NCT(상위 = cut 절단), assemble 조립.
--  - 표시 순서는 지금 화면 순서(절단→절곡→용접→도금→도장→포밍)를 유지하고, 조립은 용접 뒤, 하위공정은 절단 바로 뒤. 관리자가 나중에 바꿀 수 있다.
--  - 실적이 있는 공정은 지울 수 없다(외래키). 쓰지 않으려면 active=false(비활성).
-- 바뀌는 DB 제약·함수(6개 코드를 직접 적었던 곳):
--  line_stages·profiles·production_entries·production_corrections → 공정 마스터 외래키, mes_production_templates → 검사 트리거,
--  approve_mes_sales_production·request_mes_production_change·mes_work_plan_line_state·edit_mes_order → public.mes_process_codes()로 검사.
--  (공정 개수 상한 6 → 20. 그 밖의 동작은 그대로)
-- 이카운트 전송은 공정 코드를 쓰지 않으므로 영향 없음.

create table if not exists public.mes_processes (
    code text primary key,
    name text not null,
    parent_code text references public.mes_processes(code),
    kind text not null default 'internal',
    sort_order integer not null default 0,
    active boolean not null default true,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_processes_code_check check (code ~ '^[a-z][a-z0-9_]{1,29}$'),
    constraint mes_processes_name_check check (length(btrim(name)) between 1 and 30),
    constraint mes_processes_kind_check check (kind in ('internal','outsource')),
    constraint mes_processes_parent_check check (parent_code is distinct from code)
);
comment on table public.mes_processes is '공정 마스터. kind: internal 사내, outsource 외주(도금·도장). parent_code: 상위공정(샤링·레이저·NCT → 절단). 실적이 있으면 삭제 대신 active=false';

insert into public.mes_processes(code,name,parent_code,kind,sort_order) values
  ('cut','절단',null,'internal',10),
  ('shear','샤링','cut','internal',11),
  ('laser','레이저','cut','internal',12),
  ('nct','NCT','cut','internal',13),
  ('bend','절곡',null,'internal',20),
  ('weld','용접',null,'internal',30),
  ('assemble','조립',null,'internal',35),
  ('plate','도금',null,'outsource',40),
  ('paint','도장',null,'outsource',50),
  ('form','포밍',null,'internal',60)
on conflict (code) do nothing;

alter table public.mes_processes enable row level security;
drop policy if exists mes_processes_read on public.mes_processes;
create policy mes_processes_read on public.mes_processes for select to authenticated using (true);
drop policy if exists mes_processes_admin on public.mes_processes;
create policy mes_processes_admin on public.mes_processes to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.mes_processes to authenticated;
grant insert, update, delete on public.mes_processes to authenticated;

-- 공정 코드 목록(표시 순서). 검사용이라 비활성 공정도 포함(기존 데이터 수정 시 막히지 않게). 새로 고르는 목록은 화면에서 active만 보여 준다.
create or replace function public.mes_process_codes() returns text[]
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(array_agg(code order by sort_order, code), '{}') from public.mes_processes $$;
create or replace function public.mes_process_names() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(jsonb_object_agg(code, name), '{}'::jsonb) from public.mes_processes $$;
revoke all on function public.mes_process_codes() from public, anon;
revoke all on function public.mes_process_names() from public, anon;
grant execute on function public.mes_process_codes() to authenticated;
grant execute on function public.mes_process_names() to authenticated;

-- 고정 제약 → 공정 마스터 외래키
alter table public.line_stages drop constraint if exists line_stages_stage_check;
alter table public.line_stages drop constraint if exists line_stages_stage_fkey;
alter table public.line_stages add constraint line_stages_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.profiles drop constraint if exists profiles_stage_check;
alter table public.profiles drop constraint if exists profiles_stage_fkey;
alter table public.profiles add constraint profiles_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.production_entries drop constraint if exists production_entries_stage_fkey;
alter table public.production_entries add constraint production_entries_stage_fkey foreign key (stage) references public.mes_processes(code);
alter table public.production_corrections drop constraint if exists production_corrections_stage_fkey;
alter table public.production_corrections add constraint production_corrections_stage_fkey foreign key (stage) references public.mes_processes(code);

-- 품목코드별 기본공정 템플릿(배열이라 외래키 대신 트리거로 검사)
alter table public.mes_production_templates drop constraint if exists mes_production_templates_stages_check;
create or replace function public.check_mes_production_template_stages() returns trigger
    language plpgsql
    set search_path to ''
    as $$
begin
  if new.stages is null or cardinality(new.stages) not between 1 and 20 or array_position(new.stages, null) is not null
     or not new.stages <@ public.mes_process_codes()
     or cardinality(new.stages) <> (select count(distinct v) from unnest(new.stages) as s(v)) then
    raise exception '기본공정 템플릿의 공정이 올바르지 않습니다.';
  end if;
  return new;
end $$;
drop trigger if exists mes_production_templates_stages_check on public.mes_production_templates;
create trigger mes_production_templates_stages_check before insert or update on public.mes_production_templates
  for each row execute function public.check_mes_production_template_stages();

-- 6개 코드를 직접 적었던 함수: 공정 마스터로 검사(그 밖의 내용은 기존 그대로)
create or replace function public.approve_mes_sales_production(p_order_id uuid, p_revision integer, p_note text, p_plan jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
       or stages is null or cardinality(stages) not between 1 and 20
       or array_position(stages, null) is not null
       or not stages <@ public.mes_process_codes()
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

create or replace function public.request_mes_production_change(p_line_id uuid, p_quantity numeric, p_spec text, p_stages text[], p_reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare line public.order_lines; current_plan jsonb; proposed jsonb; request_id uuid;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Administrator required'; end if;
  select l.* into line from public.order_lines l join public.mes_production_approvals a
    on a.production_order_id=l.order_id where l.id=p_line_id for update of l;
  if not found then raise exception 'Approved production line required'; end if;
  if p_quantity is null or p_quantity<=0 or p_quantity>=1000000000 or p_spec is null or length(p_spec)>500
    or p_stages is null or cardinality(p_stages) not between 1 and 20 or array_position(p_stages,null) is not null
    or not p_stages <@ public.mes_process_codes()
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

create or replace function public.mes_work_plan_line_state(p jsonb, p_line integer) returns text
    language plpgsql stable
    set search_path to ''
    as $$
declare
  st text[];
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'unset'; end if;
  if p ? 'stages' and jsonb_typeof(p->'stages') <> 'array' then raise exception '%번 품목: 공정 형식 오류', p_line; end if;
  select coalesce(array_agg(value order by n), '{}') into st
    from jsonb_array_elements_text(coalesce(p->'stages','[]'::jsonb)) with ordinality as x(value,n);
  if cardinality(st) > 20 or not st <@ public.mes_process_codes()
     or cardinality(st) <> (select count(distinct v) from unnest(st) as s(v)) then
    raise exception '%번 품목: 공정 선택 오류', p_line;
  end if;
  if length(coalesce(p->>'note','')) > 1000 then raise exception '%번 품목: 작업 특이사항은 1000자 이내', p_line; end if;
  if p ? 'stageNotes' then
    if jsonb_typeof(p->'stageNotes') <> 'object' then raise exception '%번 품목: 공정 코멘트 형식 오류', p_line; end if;
    for k in select jsonb_object_keys(p->'stageNotes') loop
      if not k = any(public.mes_process_codes()) or length(coalesce(p->'stageNotes'->>k,'')) > 500 then
        raise exception '%번 품목: 공정 코멘트 오류', p_line;
      end if;
    end loop;
  end if;
  if coalesce((p->>'none')::boolean, false) then
    if cardinality(st) > 0 then raise exception '%번 품목: 공정 없음과 공정을 함께 지정할 수 없습니다', p_line; end if;
    return 'none';
  end if;
  return case when cardinality(st) > 0 then 'set' else 'unset' end;
end;
$$;

create or replace function public.edit_mes_order(p_order_id uuid, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders;
  v jsonb;
  l public.order_lines;
  before_doc jsonb;
  new_id uuid;
  qty numeric;
  unit text;
  st text[];
  bad text;
  next_no integer;
  label text;
  all_stages constant text[] := public.mes_process_codes();  -- 공정 마스터 표시 순서
  stage_names constant jsonb := public.mes_process_names();
begin
  if actor is null or not public.can_plan_work() then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  select * into o from public.orders where id=p_order_id for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  if jsonb_typeof(p_header)<>'object' or jsonb_typeof(p_lines)<>'array' then raise exception '수정 내용 형식이 올바르지 않습니다.'; end if;
  if nullif(btrim(p_header->>'customer'),'') is null then raise exception '거래처명을 입력하세요.'; end if;
  if nullif(p_header->>'due_date','') is not null and (p_header->>'due_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식이 올바르지 않습니다.'; end if;

  before_doc := public.mes_order_snapshot(p_order_id);
  insert into public.mes_order_edit_permits values(pg_current_xact_id()) on conflict do nothing;

  update public.orders set
    customer = btrim(p_header->>'customer'),
    project = coalesce(btrim(p_header->>'project'),''),
    due_date = nullif(p_header->>'due_date','')::date,
    customer_contact = nullif(btrim(p_header->>'customer_contact'),''),
    our_contact = nullif(btrim(p_header->>'our_contact'),''),
    order_remark = nullif(btrim(p_header->>'order_remark'),''),
    special_note = nullif(p_header->>'special_note',''),
    freight_terms = nullif(btrim(p_header->>'freight_terms'),''),
    site_address = nullif(btrim(p_header->>'site_address'),'')
  where id=p_order_id;

  select coalesce(max(line_no),0) into next_no from public.order_lines where order_id=p_order_id;

  for v in select value from jsonb_array_elements(p_lines) loop
    -- 공통 값 검사
    st := coalesce(array(select jsonb_array_elements_text(coalesce(v->'stages','[]'::jsonb))),'{}');
    if exists(select from unnest(st) x where not x=any(all_stages)) then raise exception '알 수 없는 공정이 있습니다.'; end if;
    st := array(select x from unnest(all_stages) with ordinality a(x,n) where x=any(st) order by n);

    if nullif(v->>'id','') is null then
      if coalesce((v->>'delete')::boolean,false) then continue; end if;
      label := '새 품목 '||coalesce(nullif(btrim(v->>'item_name'),''),'');
      if nullif(btrim(v->>'item_name'),'') is null then raise exception '새 품목의 품목명을 입력하세요.'; end if;
      qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
      if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
      if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
      next_no := next_no+1;
      insert into public.order_lines(order_id,line_no,item_name,spec,thickness,treatment,order_qty,order_unit,production_unit,factor,item_weight,item_note)
        values(p_order_id,next_no,btrim(v->>'item_name'),coalesce(v->>'spec',''),coalesce(v->>'thickness',''),coalesce(v->>'treatment',''),
               qty,unit,unit,1,nullif(v->>'item_weight',''),nullif(v->>'item_note',''))
        returning id into new_id;
      insert into public.line_stages(line_id,stage,sort_order) select new_id,x,n::integer from unnest(st) with ordinality a(x,n);
      continue;
    end if;

    select * into l from public.order_lines where id=(v->>'id')::uuid and order_id=p_order_id;
    if not found then raise exception '이 발주서에 없는 품목이 있습니다.'; end if;
    label := l.line_no||'번 '||l.item_name;

    if coalesce((v->>'delete')::boolean,false) then
      bad := case
        when exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id) then '생산 실적이 있어 삭제할 수 없습니다'
        when exists(select from public.dispatch_request_items d where d.line_id=l.id) or exists(select from public.dispatch_request_additions d where d.line_id=l.id) then '출고요청 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.stock_movements m where m.line_id=l.id) then '재고 이동 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.mes_production_changes c where c.line_id=l.id) then '공정 변경 요청 이력이 있어 삭제할 수 없습니다'
        else null end;
      if bad is not null then raise exception '%: %', label, bad; end if;
      delete from public.line_stages where line_id=l.id;
      delete from public.order_lines where id=l.id;
      continue;
    end if;

    if nullif(btrim(v->>'item_name'),'') is null then raise exception '%: 품목명을 입력하세요.', label; end if;
    qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
    if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
    if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
    if unit<>l.order_unit and (exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id)) then
      raise exception '%: 생산 실적이 있어 단위를 바꿀 수 없습니다.', label;
    end if;
    -- 실적이 있는 공정은 뺄 수 없음
    select string_agg(stage_names->>s.stage, ', ') into bad from public.line_stages s
      where s.line_id=l.id and not s.stage=any(st)
        and (exists(select from public.production_entries e where e.line_id=l.id and e.stage=s.stage)
          or exists(select from public.production_corrections c where c.line_id=l.id and c.stage=s.stage));
    if bad is not null then raise exception '%: 생산 실적이 있는 공정(%)은 뺄 수 없습니다.', label, bad; end if;

    if unit<>l.order_unit then
      update public.order_lines set order_unit=unit, production_unit=unit, factor=1 where id=l.id;
      l.factor := 1;
    end if;
    -- 이미 생산한 수량보다 적게 줄일 수 없음(생산단위 기준)
    select string_agg((stage_names->>s.stage)||' '||trim(to_char(done,'FM999999990.###')), ', ') into bad from (
      select s.stage, coalesce((select sum(e.qty) from public.production_entries e where e.line_id=l.id and e.stage=s.stage),0)
        - coalesce((select sum(c.qty) from public.production_corrections c where c.line_id=l.id and c.stage=s.stage),0) as done
      from public.line_stages s where s.line_id=l.id and s.stage=any(st)) s
      where done > qty/l.factor + 1e-9;
    if bad is not null then raise exception '%: 이미 생산한 수량(%)보다 적게 줄일 수 없습니다.', label, bad; end if;

    update public.order_lines set
      item_name=btrim(v->>'item_name'), spec=coalesce(v->>'spec',''), thickness=coalesce(v->>'thickness',''), treatment=coalesce(v->>'treatment',''),
      order_qty=qty, item_weight=nullif(v->>'item_weight',''), item_note=nullif(v->>'item_note','')
    where id=l.id;
    delete from public.line_stages where line_id=l.id and not stage=any(st);
    insert into public.line_stages(line_id,stage,sort_order) select l.id,x,n::integer from unnest(st) with ordinality a(x,n)
      on conflict(line_id,stage) do update set sort_order=excluded.sort_order;
  end loop;

  if not exists(select from public.order_lines where order_id=p_order_id) then raise exception '품목이 하나 이상 있어야 합니다.'; end if;
  delete from public.mes_order_edit_permits where transaction_id=pg_current_xact_id();
  insert into public.mes_order_edit_history(order_id,actor,before,after) values(p_order_id,actor,before_doc,public.mes_order_snapshot(p_order_id));
  return jsonb_build_object('ok', true);
end;
$$;

-- ===================== 20261213150000_process_subdivide.sql =====================
-- 생산공정 개선 2단계: 절단 하위공정(샤링·레이저·NCT) 지정, 품목별 공정 순서 유지(2026-12-13, docs/생산공정개선-분석.md)
-- 1) mes_work_plan_line_state: 하위공정이 있는 상위공정(절단)만 지정한 품목은 '미지정'(unset)으로 본다.
--    → 작업대기 저장은 되지만 작업지시는 하위공정을 골라야 할 수 있다. 기존 작업대기 저장분에 '절단'만 있으면 다시 골라야 한다(데이터는 그대로).
--    이미 작업지시된 기존 '절단' 공정·실적은 그대로 둔다(변환하지 않음).
-- 2) edit_mes_order(발주서 수정): 공정을 표시 순서로 다시 정렬하던 것을 없애고, 보낸 순서를 그대로 저장한다(중복은 거부).
-- 그 밖의 동작은 20261213140000_process_master.sql 정의와 같다.

create or replace function public.mes_work_plan_line_state(p jsonb, p_line integer) returns text
    language plpgsql stable
    set search_path to ''
    as $$
declare
  st text[];
  k text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return 'unset'; end if;
  if p ? 'stages' and jsonb_typeof(p->'stages') <> 'array' then raise exception '%번 품목: 공정 형식 오류', p_line; end if;
  select coalesce(array_agg(value order by n), '{}') into st
    from jsonb_array_elements_text(coalesce(p->'stages','[]'::jsonb)) with ordinality as x(value,n);
  if cardinality(st) > 20 or not st <@ public.mes_process_codes()
     or cardinality(st) <> (select count(distinct v) from unnest(st) as s(v)) then
    raise exception '%번 품목: 공정 선택 오류', p_line;
  end if;
  if length(coalesce(p->>'note','')) > 1000 then raise exception '%번 품목: 작업 특이사항은 1000자 이내', p_line; end if;
  if p ? 'stageNotes' then
    if jsonb_typeof(p->'stageNotes') <> 'object' then raise exception '%번 품목: 공정 코멘트 형식 오류', p_line; end if;
    for k in select jsonb_object_keys(p->'stageNotes') loop
      if not k = any(public.mes_process_codes()) or length(coalesce(p->'stageNotes'->>k,'')) > 500 then
        raise exception '%번 품목: 공정 코멘트 오류', p_line;
      end if;
    end loop;
  end if;
  if coalesce((p->>'none')::boolean, false) then
    if cardinality(st) > 0 then raise exception '%번 품목: 공정 없음과 공정을 함께 지정할 수 없습니다', p_line; end if;
    return 'none';
  end if;
  -- 하위공정이 있는 상위공정(절단)만 지정 = 하위공정 미지정 → 작업지시 전 '미지정'으로 본다(저장은 됨)
  if exists(select 1 from unnest(st) as s(v) join public.mes_processes c on c.parent_code = s.v and c.active) then return 'unset'; end if;
  return case when cardinality(st) > 0 then 'set' else 'unset' end;
end;
$$;

create or replace function public.edit_mes_order(p_order_id uuid, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders;
  v jsonb;
  l public.order_lines;
  before_doc jsonb;
  new_id uuid;
  qty numeric;
  unit text;
  st text[];
  bad text;
  next_no integer;
  label text;
  all_stages constant text[] := public.mes_process_codes();  -- 공정 마스터 표시 순서
  stage_names constant jsonb := public.mes_process_names();
begin
  if actor is null or not public.can_plan_work() then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  select * into o from public.orders where id=p_order_id for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  if jsonb_typeof(p_header)<>'object' or jsonb_typeof(p_lines)<>'array' then raise exception '수정 내용 형식이 올바르지 않습니다.'; end if;
  if nullif(btrim(p_header->>'customer'),'') is null then raise exception '거래처명을 입력하세요.'; end if;
  if nullif(p_header->>'due_date','') is not null and (p_header->>'due_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식이 올바르지 않습니다.'; end if;

  before_doc := public.mes_order_snapshot(p_order_id);
  insert into public.mes_order_edit_permits values(pg_current_xact_id()) on conflict do nothing;

  update public.orders set
    customer = btrim(p_header->>'customer'),
    project = coalesce(btrim(p_header->>'project'),''),
    due_date = nullif(p_header->>'due_date','')::date,
    customer_contact = nullif(btrim(p_header->>'customer_contact'),''),
    our_contact = nullif(btrim(p_header->>'our_contact'),''),
    order_remark = nullif(btrim(p_header->>'order_remark'),''),
    special_note = nullif(p_header->>'special_note',''),
    freight_terms = nullif(btrim(p_header->>'freight_terms'),''),
    site_address = nullif(btrim(p_header->>'site_address'),'')
  where id=p_order_id;

  select coalesce(max(line_no),0) into next_no from public.order_lines where order_id=p_order_id;

  for v in select value from jsonb_array_elements(p_lines) loop
    -- 공통 값 검사
    st := coalesce(array(select jsonb_array_elements_text(coalesce(v->'stages','[]'::jsonb))),'{}');
    if exists(select from unnest(st) x where not x=any(all_stages)) then raise exception '알 수 없는 공정이 있습니다.'; end if;
    -- 품목별 공정 순서는 보낸 순서 그대로(2단계: 순서 변경 가능). 같은 공정 중복은 거부
    if cardinality(st) <> (select count(distinct x) from unnest(st) x) then raise exception '같은 공정이 두 번 들어 있습니다.'; end if;

    if nullif(v->>'id','') is null then
      if coalesce((v->>'delete')::boolean,false) then continue; end if;
      label := '새 품목 '||coalesce(nullif(btrim(v->>'item_name'),''),'');
      if nullif(btrim(v->>'item_name'),'') is null then raise exception '새 품목의 품목명을 입력하세요.'; end if;
      qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
      if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
      if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
      next_no := next_no+1;
      insert into public.order_lines(order_id,line_no,item_name,spec,thickness,treatment,order_qty,order_unit,production_unit,factor,item_weight,item_note)
        values(p_order_id,next_no,btrim(v->>'item_name'),coalesce(v->>'spec',''),coalesce(v->>'thickness',''),coalesce(v->>'treatment',''),
               qty,unit,unit,1,nullif(v->>'item_weight',''),nullif(v->>'item_note',''))
        returning id into new_id;
      insert into public.line_stages(line_id,stage,sort_order) select new_id,x,n::integer from unnest(st) with ordinality a(x,n);
      continue;
    end if;

    select * into l from public.order_lines where id=(v->>'id')::uuid and order_id=p_order_id;
    if not found then raise exception '이 발주서에 없는 품목이 있습니다.'; end if;
    label := l.line_no||'번 '||l.item_name;

    if coalesce((v->>'delete')::boolean,false) then
      bad := case
        when exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id) then '생산 실적이 있어 삭제할 수 없습니다'
        when exists(select from public.dispatch_request_items d where d.line_id=l.id) or exists(select from public.dispatch_request_additions d where d.line_id=l.id) then '출고요청 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.stock_movements m where m.line_id=l.id) then '재고 이동 기록이 있어 삭제할 수 없습니다'
        when exists(select from public.mes_production_changes c where c.line_id=l.id) then '공정 변경 요청 이력이 있어 삭제할 수 없습니다'
        else null end;
      if bad is not null then raise exception '%: %', label, bad; end if;
      delete from public.line_stages where line_id=l.id;
      delete from public.order_lines where id=l.id;
      continue;
    end if;

    if nullif(btrim(v->>'item_name'),'') is null then raise exception '%: 품목명을 입력하세요.', label; end if;
    qty := nullif(v->>'order_qty','')::numeric; unit := v->>'order_unit';
    if qty is null or qty<=0 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
    if unit is null or not unit=any(array['M','EA','SET']) then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
    if unit<>l.order_unit and (exists(select from public.production_entries e where e.line_id=l.id) or exists(select from public.production_corrections c where c.line_id=l.id)) then
      raise exception '%: 생산 실적이 있어 단위를 바꿀 수 없습니다.', label;
    end if;
    -- 실적이 있는 공정은 뺄 수 없음
    select string_agg(stage_names->>s.stage, ', ') into bad from public.line_stages s
      where s.line_id=l.id and not s.stage=any(st)
        and (exists(select from public.production_entries e where e.line_id=l.id and e.stage=s.stage)
          or exists(select from public.production_corrections c where c.line_id=l.id and c.stage=s.stage));
    if bad is not null then raise exception '%: 생산 실적이 있는 공정(%)은 뺄 수 없습니다.', label, bad; end if;

    if unit<>l.order_unit then
      update public.order_lines set order_unit=unit, production_unit=unit, factor=1 where id=l.id;
      l.factor := 1;
    end if;
    -- 이미 생산한 수량보다 적게 줄일 수 없음(생산단위 기준)
    select string_agg((stage_names->>s.stage)||' '||trim(to_char(done,'FM999999990.###')), ', ') into bad from (
      select s.stage, coalesce((select sum(e.qty) from public.production_entries e where e.line_id=l.id and e.stage=s.stage),0)
        - coalesce((select sum(c.qty) from public.production_corrections c where c.line_id=l.id and c.stage=s.stage),0) as done
      from public.line_stages s where s.line_id=l.id and s.stage=any(st)) s
      where done > qty/l.factor + 1e-9;
    if bad is not null then raise exception '%: 이미 생산한 수량(%)보다 적게 줄일 수 없습니다.', label, bad; end if;

    update public.order_lines set
      item_name=btrim(v->>'item_name'), spec=coalesce(v->>'spec',''), thickness=coalesce(v->>'thickness',''), treatment=coalesce(v->>'treatment',''),
      order_qty=qty, item_weight=nullif(v->>'item_weight',''), item_note=nullif(v->>'item_note','')
    where id=l.id;
    delete from public.line_stages where line_id=l.id and not stage=any(st);
    insert into public.line_stages(line_id,stage,sort_order) select l.id,x,n::integer from unnest(st) with ordinality a(x,n)
      on conflict(line_id,stage) do update set sort_order=excluded.sort_order;
  end loop;

  if not exists(select from public.order_lines where order_id=p_order_id) then raise exception '품목이 하나 이상 있어야 합니다.'; end if;
  delete from public.mes_order_edit_permits where transaction_id=pg_current_xact_id();
  insert into public.mes_order_edit_history(order_id,actor,before,after) values(p_order_id,actor,before_doc,public.mes_order_snapshot(p_order_id));
  return jsonb_build_object('ok', true);
end;
$$;

-- ===================== 20261213160000_workstations.sql =====================
-- 생산공정 개선 3단계: 작업장·담당공정·작업자(실제 처리자) (2026-12-13, docs/생산공정개선-분석.md)
-- 공정·작업장·사람을 따로 관리한다.
--  - mes_workstations: 작업장(예: 절곡 작업장). 하나의 작업장에 여러 공정(mes_workstation_processes)
--  - mes_workstation_users: 작업장의 공정을 처리할 수 있는 로그인 계정(작업장 공용 태블릿 계정 또는 개인 계정). 한 계정이 여러 작업장 가능
--  - mes_workers: 실제 작업자 이름(로그인 계정이 없어도 됨). mes_workstation_workers: 그 작업장 태블릿에 기본으로 보일 작업자
--    (휴가·대타: 다른 작업장 작업자도 고를 수 있게 화면에서 처리, 4단계)
--  - 실적(production_entries·production_corrections)에 작업장·작업자 칸 추가(비어 있어도 됨 → 기존 실적 그대로)
-- 권한: 조회는 전 직원, 수정은 관리자만. 공정 실적 쓰기(can_write_stage)는 기존 규칙 + "내가 속한 작업장의 담당공정"
-- 작업장·작업자는 실적이 있으면 지울 수 없다(외래키) → 사용 안 함(active=false)으로.
-- 단가·이카운트와 관계없음.

create table if not exists public.mes_workstations (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    sort_order integer not null default 0,
    active boolean not null default true,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_workstations_name_check check (length(btrim(name)) between 1 and 30)
);
create table if not exists public.mes_workstation_processes (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    process_code text not null references public.mes_processes(code),
    primary key (workstation_id, process_code)
);
create table if not exists public.mes_workstation_users (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    primary key (workstation_id, user_id)
);
create index if not exists mes_workstation_users_user_idx on public.mes_workstation_users(user_id);
create table if not exists public.mes_workers (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    sort_order integer not null default 0,
    active boolean not null default true,
    user_id uuid references auth.users(id) on delete set null,
    updated_at timestamp with time zone not null default now(),
    updated_by uuid references auth.users(id),
    constraint mes_workers_name_check check (length(btrim(name)) between 1 and 30)
);
create table if not exists public.mes_workstation_workers (
    workstation_id uuid not null references public.mes_workstations(id) on delete cascade,
    worker_id uuid not null references public.mes_workers(id) on delete cascade,
    primary key (workstation_id, worker_id)
);
comment on table public.mes_workstations is '작업장. 담당공정은 mes_workstation_processes, 처리 가능한 로그인 계정은 mes_workstation_users, 기본 작업자는 mes_workstation_workers';
comment on table public.mes_workers is '실제 작업자(실적의 처리자). 로그인 계정이 없어도 된다. 실적이 있으면 삭제 대신 active=false';

do $$
declare t text;
begin
  foreach t in array array['mes_workstations','mes_workstation_processes','mes_workstation_users','mes_workers','mes_workstation_workers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- 실적에 작업장·실제 작업자 기록(기존 실적은 비어 있음)
alter table public.production_entries add column if not exists workstation_id uuid references public.mes_workstations(id);
alter table public.production_entries add column if not exists worker_id uuid references public.mes_workers(id);
alter table public.production_corrections add column if not exists workstation_id uuid references public.mes_workstations(id);
alter table public.production_corrections add column if not exists worker_id uuid references public.mes_workers(id);

-- 공정 실적 쓰기 권한: 관리자·생산관리는 모든 공정, 작업자 계정은 담당 공정(profiles.stage, 기존), 그리고 내가 속한 사용 중 작업장의 담당공정
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and (role in ('admin','production') or (role='worker' and stage=s)))
     or exists(select 1 from public.mes_workstation_users u
                 join public.mes_workstations w on w.id=u.workstation_id and w.active
                 join public.mes_workstation_processes p on p.workstation_id=w.id
                where u.user_id=(select auth.uid()) and p.process_code=s)
$$;

-- 작업장·작업자 검사(실적 등록·취소 공용)
create or replace function public.check_mes_work_actor(p_stage text, p_workstation_id uuid, p_worker_id uuid) returns void
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if p_workstation_id is not null then
    if not exists(select 1 from public.mes_workstations where id=p_workstation_id and active) then
      raise exception '사용 중인 작업장이 아닙니다.';
    end if;
    if not exists(select 1 from public.mes_workstation_processes where workstation_id=p_workstation_id and process_code=p_stage) then
      raise exception '이 작업장의 담당공정이 아닙니다.';
    end if;
    if not exists(select 1 from public.profiles where user_id=auth.uid() and role in ('admin','production'))
       and not exists(select 1 from public.mes_workstation_users where workstation_id=p_workstation_id and user_id=auth.uid()) then
      raise exception '이 작업장으로 처리할 권한이 없습니다.';
    end if;
  end if;
  if p_worker_id is not null and not exists(select 1 from public.mes_workers where id=p_worker_id and active) then
    raise exception '사용 중인 작업자가 아닙니다.';
  end if;
end $$;

-- 실적 등록(작업장·작업자 기록). 수량·권한 검사는 기존 record_production 그대로 쓴다.
create or replace function public.record_production_by(p_line_id uuid, p_stage text, p_qty numeric, p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  v_id := public.record_production(p_line_id, p_stage, p_qty);
  update public.production_entries set workstation_id=p_workstation_id, worker_id=p_worker_id where id=v_id;
  return v_id;
end $$;

-- 실적 취소(작업장·작업자 기록). 검사는 기존 correct_production 그대로.
create or replace function public.correct_production_by(p_line_id uuid, p_stage text, p_qty numeric, p_reason text, p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  v_id := public.correct_production(p_line_id, p_stage, p_qty, p_reason);
  update public.production_corrections set workstation_id=p_workstation_id, worker_id=p_worker_id where id=v_id;
  return v_id;
end $$;

revoke all on function public.check_mes_work_actor(text, uuid, uuid) from public, anon;
revoke all on function public.record_production_by(uuid, text, numeric, uuid, uuid) from public, anon;
revoke all on function public.correct_production_by(uuid, text, numeric, text, uuid, uuid) from public, anon;
grant execute on function public.check_mes_work_actor(text, uuid, uuid) to authenticated;
grant execute on function public.record_production_by(uuid, text, numeric, uuid, uuid) to authenticated;
grant execute on function public.correct_production_by(uuid, text, numeric, text, uuid, uuid) to authenticated;

-- ===================== 20261213170000_stage_flow.sql =====================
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

-- ===================== 20261213180000_outsource_moves.sql =====================
-- 생산공정 개선 5단계: 도금·도장 등 외주 공정 반출·입고(2026-12-13, docs/생산공정개선-분석.md)
-- 외주 공정(mes_processes.kind='outsource')의 수량 흐름:
--   반출대기 = 앞 공정 완료수량(첫 공정이면 계획수량) − 반출수량
--   처리중   = 반출수량 − 입고수량
--   입고수량 = 그 공정의 생산실적(실적 − 취소). 입고하면 실적이 자동 등록된다(record_production_by).
-- 반출·반출취소만 이 표에 남기고, 입고는 실적 표(production_entries)를 그대로 쓴다 → 생산현황·일보에 이중 입력 없음.
-- 입고 취소는 기존 실적 취소(correct_production_by)를 쓰면 처리중으로 되돌아간다.
-- 예전처럼 외주 공정 실적을 바로 등록한 것도 입고로 보고(반출 없이 입고), 반출 가능 수량 계산에 반영한다.

create table if not exists public.mes_outsource_moves (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references public.order_lines(id) on delete cascade,
  stage text not null references public.mes_processes(code),
  kind text not null check (kind in ('out','out_cancel')),
  qty numeric not null check (qty > 0 and qty = trunc(qty, 3)),
  vendor text,
  note text,
  workstation_id uuid references public.mes_workstations(id) on delete set null,
  worker_id uuid references public.mes_workers(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists mes_outsource_moves_line_idx on public.mes_outsource_moves(line_id, stage);
alter table public.mes_outsource_moves enable row level security;
drop policy if exists mes_outsource_moves_read on public.mes_outsource_moves;
create policy mes_outsource_moves_read on public.mes_outsource_moves for select to authenticated using (true);
-- 쓰기는 아래 함수로만(직접 insert/update/delete 정책 없음)
revoke insert, update, delete on public.mes_outsource_moves from anon, authenticated;
grant select on public.mes_outsource_moves to authenticated;

-- 반출수량(반출 − 반출취소)
create or replace function public.mes_outsource_shipped(p_line_id uuid, p_stage text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(case when kind='out' then qty else -qty end),0)
  from public.mes_outsource_moves where line_id=p_line_id and stage=p_stage
$$;

-- 공통 검사: 외주 공정·권한·수량, 품목 행 잠금. 계획수량을 돌려준다.
create or replace function public.check_mes_outsource(p_line_id uuid, p_stage text, p_qty numeric, p_workstation_id uuid, p_worker_id uuid) returns numeric
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_plan numeric;
begin
  if auth.uid() is null or not public.can_write_stage(p_stage) then
    raise exception '이 공정을 처리할 권한이 없습니다.';
  end if;
  if not exists(select 1 from public.mes_processes where code=p_stage and kind='outsource') then
    raise exception '외주 공정이 아닙니다.';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty <> trunc(p_qty, 3) then
    raise exception '수량은 0보다 큰 소수 셋째 자리 이하의 숫자여야 합니다.';
  end if;
  perform public.check_mes_work_actor(p_stage, p_workstation_id, p_worker_id);
  select l.order_qty / nullif(l.factor, 0) into v_plan
  from public.order_lines l
  join public.line_stages s on s.line_id = l.id and s.stage = p_stage
  where l.id = p_line_id for update of l;
  if v_plan is null then raise exception '해당 품목에 이 공정이 없거나 생산단위 환산이 안 되어 있습니다.'; end if;
  return v_plan;
end $$;

-- 반출: 반출수량 + 이번 수량 ≤ 앞 공정 완료수량(첫 공정이면 계획수량)
create or replace function public.ship_outsource(p_line_id uuid, p_stage text, p_qty numeric, p_vendor text default null, p_note text default null,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_plan numeric; v_prev text; v_cap numeric; v_base numeric; v_id uuid; my_order integer;
  fmt constant text := 'FM999999990.###';
begin
  v_plan := public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  select sort_order into my_order from public.line_stages where line_id=p_line_id and stage=p_stage;
  select stage into v_prev from public.line_stages where line_id=p_line_id and sort_order<my_order order by sort_order desc limit 1;
  v_cap := case when v_prev is null then v_plan else least(v_plan, public.mes_stage_net(p_line_id, v_prev)) end;
  v_base := greatest(public.mes_outsource_shipped(p_line_id, p_stage), public.mes_stage_net(p_line_id, p_stage));
  if v_base + p_qty > v_cap + 1e-9 then
    raise exception '반출할 수 있는 수량은 %입니다(앞 공정 완료 %, 이미 반출 %).',
      trim(to_char(greatest(v_cap - v_base, 0), fmt)), trim(to_char(v_cap, fmt)), trim(to_char(v_base, fmt));
  end if;
  insert into public.mes_outsource_moves(line_id, stage, kind, qty, vendor, note, workstation_id, worker_id, created_by)
  values(p_line_id, p_stage, 'out', p_qty, nullif(btrim(coalesce(p_vendor,'')),''), nullif(btrim(coalesce(p_note,'')),''), p_workstation_id, p_worker_id, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- 반출 취소: 처리중(반출 − 입고) 수량까지만
create or replace function public.cancel_outsource_ship(p_line_id uuid, p_stage text, p_qty numeric, p_reason text,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_open numeric; v_id uuid; fmt constant text := 'FM999999990.###';
begin
  perform public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  if p_reason is null or length(btrim(p_reason)) not between 2 and 500 then
    raise exception '반출 취소 사유를 2자 이상 입력하세요.';
  end if;
  v_open := public.mes_outsource_shipped(p_line_id, p_stage) - public.mes_stage_net(p_line_id, p_stage);
  if p_qty > v_open + 1e-9 then
    raise exception '처리중 수량 %까지만 반출 취소할 수 있습니다.', trim(to_char(greatest(v_open,0), fmt));
  end if;
  insert into public.mes_outsource_moves(line_id, stage, kind, qty, note, workstation_id, worker_id, created_by)
  values(p_line_id, p_stage, 'out_cancel', p_qty, btrim(p_reason), p_workstation_id, p_worker_id, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- 입고: 처리중 수량까지만, 생산실적으로 자동 등록(작업장·처리자 함께)
create or replace function public.receive_outsource(p_line_id uuid, p_stage text, p_qty numeric,
  p_workstation_id uuid default null, p_worker_id uuid default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_open numeric; fmt constant text := 'FM999999990.###';
begin
  perform public.check_mes_outsource(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
  v_open := public.mes_outsource_shipped(p_line_id, p_stage) - public.mes_stage_net(p_line_id, p_stage);
  if p_qty > v_open + 1e-9 then
    raise exception '처리중(반출 후 입고 전) 수량 %까지만 입고할 수 있습니다.', trim(to_char(greatest(v_open,0), fmt));
  end if;
  return public.record_production_by(p_line_id, p_stage, p_qty, p_workstation_id, p_worker_id);
end $$;

-- 4단계 흐름 검사 보완: 앞 공정 실적 취소 때 다음 외주 공정의 반출수량(처리중 포함)보다 적게 못 줄인다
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
    -- 다음 공정이 외주면 반출한 수량(업체로 나간 물건)도 지켜야 한다
    v := greatest(public.mes_stage_net(p_line_id, other), public.mes_outsource_shipped(p_line_id, other));
    if mine + p_delta < v - 1e-9 then
      raise exception '다음 공정(%)이 이미 %만큼 완료했거나 반출해서 그보다 적게 취소할 수 없습니다. 다음 공정부터 취소하세요.',
        coalesce((select name from public.mes_processes where code=other),other), trim(to_char(v,fmt));
    end if;
  end if;
end $$;

revoke all on function public.mes_outsource_shipped(uuid, text) from public, anon;
revoke all on function public.check_mes_outsource(uuid, text, numeric, uuid, uuid) from public, anon, authenticated;
revoke all on function public.ship_outsource(uuid, text, numeric, text, text, uuid, uuid) from public, anon;
revoke all on function public.cancel_outsource_ship(uuid, text, numeric, text, uuid, uuid) from public, anon;
revoke all on function public.receive_outsource(uuid, text, numeric, uuid, uuid) from public, anon;
grant execute on function public.mes_outsource_shipped(uuid, text) to authenticated;
grant execute on function public.ship_outsource(uuid, text, numeric, text, text, uuid, uuid) to authenticated;
grant execute on function public.cancel_outsource_ship(uuid, text, numeric, text, uuid, uuid) to authenticated;
grant execute on function public.receive_outsource(uuid, text, numeric, uuid, uuid) to authenticated;

-- ===================== 20261214090000_none_reason_read.sql =====================
-- 품목 구분(구매품·재고·외주·사급)을 작업지시서·발주서 조회 화면에서 보여주기 위한 조회 함수(2026-12-14).
-- 공정 없음 품목뿐 아니라 공정이 있는 품목도 구분을 가질 수 있다(예: 재고 + 도장).
-- 구분은 작업대기 계획 JSON(noneReason, 예전 이름 그대로)에만 저장되어 있고, 작업지시 때 mes_production_approvals.line_plan에 그대로 남는다
-- (line_plan 순서 = order_lines.line_no - 1, instruct_mes_work_order 참고).
-- mes_production_approvals는 관리자·영업만 읽을 수 있어서, 구분 값만 꺼내 주는 함수를 둔다(작업자 포함 로그인 계정 전부).
-- 표 구조 변경·데이터 쓰기 없음.

create or replace function public.list_mes_none_reasons() returns table(line_id uuid, reason text)
    language sql stable security definer
    set search_path to ''
    as $$
  with latest as (
    select distinct on (a.production_order_id) a.production_order_id, a.line_plan
      from public.mes_production_approvals a
     where jsonb_typeof(a.line_plan) = 'array'
     order by a.production_order_id, a.approved_at desc
  )
  select l.id, p.value->>'noneReason'
    from latest
    join lateral jsonb_array_elements(latest.line_plan) with ordinality as p(value, n) on true
    join public.order_lines l on l.order_id = latest.production_order_id and l.line_no = p.n
   where auth.uid() is not null
     and jsonb_typeof(p.value) = 'object'
     and p.value->>'noneReason' in ('구매품','재고','외주','사급');
$$;

revoke all on function public.list_mes_none_reasons() from public, anon;
grant execute on function public.list_mes_none_reasons() to authenticated;

-- ===================== 20261214100000_line_ready.sql =====================
-- 공정 없음 품목(구매품·재고·외주·사급) 출고 준비 확인(2026-12-14).
-- 공정이 없는 품목은 생산 실적이 없어 "준비됨"을 알 수 없으므로, 출하 담당자(dispatch_handlers)나 관리자가 직접 확인한다.
-- 확인 = 품목 전체 단위(수량 없음), 누가·언제 남김. 확인 취소 가능(행 삭제).
-- 출고요청을 막지는 않는다(화면에서 경고만). 기존 표·데이터 변경 없음.

create table if not exists public.mes_line_ready (
  line_id uuid primary key references public.order_lines(id) on delete cascade,
  ready_at timestamptz not null default now(),
  ready_by uuid not null
);
alter table public.mes_line_ready enable row level security;
drop policy if exists mes_line_ready_read on public.mes_line_ready;
create policy mes_line_ready_read on public.mes_line_ready for select to authenticated using (true);
revoke all on public.mes_line_ready from anon;
revoke insert, update, delete on public.mes_line_ready from authenticated;
grant select on public.mes_line_ready to authenticated;

-- 준비 확인 목록(확인한 사람 이름 포함). 로그인 계정 전부 읽기 가능.
create or replace function public.list_mes_line_ready() returns table(line_id uuid, ready_at timestamptz, ready_by_name text)
    language sql stable security definer
    set search_path to ''
    as $$
  select r.line_id, r.ready_at, coalesce(nullif(p.display_name,''), '이름 없음')
    from public.mes_line_ready r
    left join public.profiles p on p.user_id = r.ready_by
   where auth.uid() is not null;
$$;

-- 준비 확인/취소. 출하 담당자·관리자만, 공정 없는 품목만.
create or replace function public.set_mes_line_ready(p_line_id uuid, p_ready boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 준비 확인을 할 수 있습니다.';
  end if;
  perform 1 from public.order_lines where id = p_line_id for update;
  if not found then raise exception '품목을 찾을 수 없습니다.'; end if;
  if exists(select 1 from public.line_stages s where s.line_id = p_line_id) then
    raise exception '공정이 있는 품목은 생산 실적으로 준비 상태가 정해집니다.';
  end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by) values (p_line_id, now(), actor)
      on conflict (line_id) do update set ready_at = excluded.ready_at, ready_by = excluded.ready_by;
  else
    delete from public.mes_line_ready where line_id = p_line_id;
  end if;
end;
$$;

revoke all on function public.list_mes_line_ready() from public, anon;
revoke all on function public.set_mes_line_ready(uuid, boolean) from public, anon;
grant execute on function public.list_mes_line_ready() to authenticated;
grant execute on function public.set_mes_line_ready(uuid, boolean) to authenticated;

-- ===================== 20261214110000_line_done_all.sql =====================
-- 개발 방향 변경(2026-12-14): 공정 등록 폐지. 품목 완료는 작업지시서에서 출하팀(dispatch_handlers)·관리자가 체크한다.
-- 20261214100000_line_ready의 "준비 확인"을 모든 품목(공정이 있던 예전 품목 포함)의 "완료 체크"로 넓힌다.
-- 1) set_mes_line_ready: 공정 있는 품목 거부 조건 제거
-- 2) set_mes_lines_ready: 여러 품목 한 번에 완료/취소(작업지시서 "전체 완료"·"선택 완료")
-- 기존 표·데이터 변경 없음.

create or replace function public.set_mes_line_ready(p_line_id uuid, p_ready boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 완료 체크를 할 수 있습니다.';
  end if;
  perform 1 from public.order_lines where id = p_line_id for update;
  if not found then raise exception '품목을 찾을 수 없습니다.'; end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by) values (p_line_id, now(), actor)
      on conflict (line_id) do update set ready_at = excluded.ready_at, ready_by = excluded.ready_by;
  else
    delete from public.mes_line_ready where line_id = p_line_id;
  end if;
end;
$$;

create or replace function public.set_mes_lines_ready(p_line_ids uuid[], p_ready boolean) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer := 0;
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 완료 체크를 할 수 있습니다.';
  end if;
  if p_line_ids is null or cardinality(p_line_ids) = 0 then return 0; end if;
  if cardinality(p_line_ids) > 2000 then raise exception '한 번에 너무 많은 품목입니다.'; end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by)
      select l.id, now(), actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do nothing;
    get diagnostics n = row_count;
  else
    delete from public.mes_line_ready where line_id = any(p_line_ids);
    get diagnostics n = row_count;
  end if;
  return n;
end;
$$;

revoke all on function public.set_mes_lines_ready(uuid[], boolean) from public, anon;
grant execute on function public.set_mes_lines_ready(uuid[], boolean) to authenticated;

-- ===================== 20261215090000_order_draft.sql =====================
-- 발주서 임시저장(2026-12-15, 사용자 요청: 스펙(규격·수량 등)이 확정되지 않은 발주서를 임시저장으로 표시)
-- 흐름 변경: 작업대기 메뉴를 없애고 발주서 조회에서 바로 작업지시한다.
--   발주서 등록 → 발주서 조회(작업지시 전 / 임시저장) → 선택해서 '작업지시' → 작업지시서
-- 임시저장 발주서는 작업지시되지 않는다(화면에서 막고, DB에서도 막는다). 스펙이 확정되면 '임시저장 해제' 후 작업지시.
-- 권한: 작업지시와 같다(관리자·생산관리·영업 = can_plan_work). 표·기존 데이터는 지우거나 바꾸지 않는다.

-- 임시저장 표시된 발주서(작업지시 전 것만)
create table if not exists public.mes_order_drafts (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    marked_by uuid not null references auth.users(id),
    marked_at timestamp with time zone not null default now()
);
alter table public.mes_order_drafts enable row level security;
drop policy if exists mes_order_drafts_read on public.mes_order_drafts;
create policy mes_order_drafts_read on public.mes_order_drafts for select to authenticated using (public.can_plan_work());
revoke all on public.mes_order_drafts from anon, authenticated;
grant select on public.mes_order_drafts to authenticated;

-- 임시저장 표시 / 해제. 결과: {"done":[발주번호], "failed":[{"order_no","reason"}]}
create or replace function public.set_mes_orders_draft(p_order_ids uuid[], p_draft boolean) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  s public.mes_sales_orders;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '임시저장을 바꿀 권한이 없습니다.'; end if;
  if p_draft is null then raise exception '잘못된 요청입니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if p_draft then
      if exists(select from public.mes_production_approvals where sales_order_id=oid) then
        failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '이미 작업지시됨'); continue;
      end if;
      insert into public.mes_order_drafts(sales_order_id, marked_by) values(oid, actor) on conflict (sales_order_id) do nothing;
    else
      delete from public.mes_order_drafts where sales_order_id=oid;
    end if;
    done := done || to_jsonb(s.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;
revoke all on function public.set_mes_orders_draft(uuid[], boolean) from public, anon;
grant execute on function public.set_mes_orders_draft(uuid[], boolean) to authenticated;

-- 임시저장 발주서는 작업지시서를 만들 수 없게(작업지시 함수 instruct_mes_work_order는 그대로 두고, 작업지시 기록이 생길 때 막는다)
create or replace function public.mes_block_draft_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.sales_order_id is not null and exists(select from public.mes_order_drafts where sales_order_id=new.sales_order_id) then
    raise exception '임시저장 발주서입니다. 스펙을 확정하고 임시저장을 해제한 뒤 작업지시하세요.';
  end if;
  return new;
end;
$$;
drop trigger if exists mes_block_draft_instruct on public.mes_production_approvals;
create trigger mes_block_draft_instruct before insert on public.mes_production_approvals
  for each row execute function public.mes_block_draft_instruct();

-- 발주서 조회용 작업지시 전 목록: 임시저장 여부(draft, drafted_at) 추가. 나머지는 20261206170000과 같다.
create or replace function public.list_mes_unissued_orders() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'order_no', s.order_no,
      'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
      'po', coalesce(s.header->>'po',''), 'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
      'line_count', jsonb_array_length(s.lines),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', v->>'name', 'spec', v->>'spec') order by n), '[]'::jsonb)
                from jsonb_array_elements(s.lines) with ordinality as x(v,n)),
      'queued_at', e.sent_at,
      'draft', d.sales_order_id is not null,
      'drafted_at', d.marked_at
    ) order by s.order_no desc), '[]'::jsonb) into result
  from public.mes_sales_orders s
  left join public.mes_work_queue_entries e on e.sales_order_id=s.id
  left join public.mes_order_drafts d on d.sales_order_id=s.id
  where jsonb_typeof(s.lines)='array'
    and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
    and not exists(select from public.mes_order_delete_requests d2 where d2.order_id=s.id)
    and not exists(select from public.mes_work_queue_removals r where r.sales_order_id=s.id);
  return result;
end;
$$;

-- ===================== 20261215120000_nav_order.sql =====================
-- 왼쪽 메뉴 순서(2026-12-15, 사용자 요청: 관리자 모드에서 왼쪽 메뉴 순서를 바꿀 수 있게)
-- 관리자가 정한 순서를 모든 PC·모든 계정이 같이 쓴다. 읽기: 로그인한 모두, 바꾸기: 관리자만(함수로만).
-- 기존 표·데이터는 건드리지 않는다. 값은 메뉴 이름(id) 목록, 예: ["insights","lookup","work"]

create table if not exists public.mes_ui_settings (
    key text primary key,
    value jsonb not null,
    updated_by uuid references auth.users(id),
    updated_at timestamp with time zone not null default now()
);
alter table public.mes_ui_settings enable row level security;
drop policy if exists mes_ui_settings_read on public.mes_ui_settings;
create policy mes_ui_settings_read on public.mes_ui_settings for select to authenticated using (true);
revoke all on public.mes_ui_settings from anon, authenticated;
grant select on public.mes_ui_settings to authenticated;

-- 메뉴 순서 저장. p_order 가 null 이면 기본 순서로 되돌림(설정 삭제)
create or replace function public.set_mes_nav_order(p_order text[]) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not public.is_admin() then raise exception '메뉴 순서를 바꿀 권한이 없습니다(관리자만).'; end if;
  if p_order is null then
    delete from public.mes_ui_settings where key = 'nav_order';
    return;
  end if;
  if cardinality(p_order) not between 1 and 50 then raise exception '메뉴 목록이 올바르지 않습니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('nav_order', to_jsonb(p_order), actor, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.set_mes_nav_order(text[]) from public, anon;
grant execute on function public.set_mes_nav_order(text[]) to authenticated;

-- ===================== 20261215130000_dispatch_marks_done.sql =====================
-- 출고완료 → 품목 완료 연동(2026-12-15, 사용자 요청: 작업 완료 전 품목을 출고요청해서 출고완료 처리하면
--   작업지시서·발주서 조회에도 '완료'로 보여야 한다. 지금은 출고완료와 작업지시서 완료 체크가 따로 놀았음)
-- 품목 완료 표시는 mes_line_ready(작업지시서 완료 체크)를 그대로 쓴다.
-- 규칙: 출고요청이 '출고완료(dispatched)'가 되면, 그 요청의 품목 중 출고완료된 수량 합계가 발주수량 이상인 품목을 완료로 표시.
--       (일부만 출고된 품목은 완료로 바꾸지 않음. 이미 완료 체크된 품목은 그대로 둠)
-- 기존 표 구조·함수(process_dispatch_request)는 바꾸지 않고 트리거만 추가. 출고완료 취소 기능은 원래 없음.

create or replace function public.mes_dispatch_marks_lines_done() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.status = 'dispatched' and old.status is distinct from 'dispatched' then
    insert into public.mes_line_ready(line_id, ready_at, ready_by)
    select l.id, now(), coalesce(new.dispatched_by, auth.uid())
      from public.order_lines l
     where l.id in (select i.line_id from public.dispatch_request_items i where i.request_id = new.id)
       and (select coalesce(sum(i2.qty), 0)
              from public.dispatch_request_items i2
              join public.dispatch_requests r2 on r2.id = i2.request_id
             where i2.line_id = l.id and r2.status = 'dispatched') >= l.order_qty
       and coalesce(new.dispatched_by, auth.uid()) is not null
    on conflict (line_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.mes_dispatch_marks_lines_done() from public, anon, authenticated;

drop trigger if exists mes_dispatch_marks_lines_done on public.dispatch_requests;
create trigger mes_dispatch_marks_lines_done
  after update of status on public.dispatch_requests
  for each row execute function public.mes_dispatch_marks_lines_done();

-- 이미 출고완료된 품목도 맞춰 둔다(발주수량 전부 출고완료된 품목만, 이미 완료 체크된 것은 그대로)
insert into public.mes_line_ready(line_id, ready_at, ready_by)
select l.id, max(r.dispatched_at), (array_agg(r.dispatched_by order by r.dispatched_at desc))[1]
  from public.order_lines l
  join public.dispatch_request_items i on i.line_id = l.id
  join public.dispatch_requests r on r.id = i.request_id and r.status = 'dispatched'
 where r.dispatched_by is not null and r.dispatched_at is not null
 group by l.id, l.order_qty
having sum(i.qty) >= l.order_qty
on conflict (line_id) do nothing;

-- ===================== 20261216090000_order_cancel.sql =====================
-- 발주 취소(2026-12-16, 사용자 요청): 작업지시된 발주서(진행중·출고가능)도 발주서 조회에서 바로 취소
--   + 취소하면 그 발주서의 출고요청도 함께 취소(요청접수·출하팀 확인(진행중) 모두)
--   + 운영 대시보드 알림: 취소된 발주서·수정된 발주서 목록
--
-- 작업지시서(orders/order_lines), 완료 체크, 수정 이력은 지우지 않고 '취소' 표시만 한다.
--   → 취소 해제하면 완료 체크까지 그대로 돌아온다(취소된 출고요청은 돌아오지 않으므로 다시 요청).
--   → 나중에 재고관리를 만들 때 '취소된 발주서의 완료 품목을 재고로 잡을지' 정할 수 있게 기록이 남는다.
-- 이미 출고완료된 품목이 하나라도 있으면 취소하지 않는다.
-- 작업지시 전·임시저장 발주서의 취소는 예전 그대로(remove_mes_work_queue / restore_mes_work_queue).
-- 권한: 작업지시와 같다(관리자·생산관리·영업 = can_plan_work). 기존 함수·표는 바꾸지 않는다(새 표 2개, 함수, 트리거만 추가).

-- 지금 취소돼 있는 작업지시서
create table if not exists public.mes_order_cancellations (
    order_id uuid primary key references public.orders(id) on delete cascade,
    cancelled_by uuid not null references auth.users(id),
    cancelled_at timestamp with time zone not null default now()
);
alter table public.mes_order_cancellations enable row level security;
-- 모든 화면에서 취소된 발주서를 빼야 하므로 로그인 계정은 모두 읽는다(발주서 자체를 읽을 수 있는 것과 같음)
drop policy if exists mes_order_cancellations_read on public.mes_order_cancellations;
create policy mes_order_cancellations_read on public.mes_order_cancellations for select to authenticated using (true);
revoke all on public.mes_order_cancellations from anon, authenticated;
grant select on public.mes_order_cancellations to authenticated;

-- 취소·취소 해제 이력
create table if not exists public.mes_order_cancel_log (
    id bigint generated always as identity primary key,
    order_id uuid not null references public.orders(id) on delete cascade,
    action text not null check (action in ('cancel','restore')),
    actor uuid not null references auth.users(id),
    acted_at timestamp with time zone not null default now(),
    detail jsonb not null default '{}'::jsonb
);
create index if not exists mes_order_cancel_log_at_idx on public.mes_order_cancel_log(acted_at desc);
alter table public.mes_order_cancel_log enable row level security;
revoke all on public.mes_order_cancel_log from anon, authenticated;

-- 작업지시된 발주서 취소. 결과: {"done":[발주번호], "failed":[{"order_no","reason"}], "dispatch_cancelled":취소된 출고요청 수}
create or replace function public.cancel_mes_orders(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  o public.orders;
  d record;
  line_ids uuid[];
  removed jsonb;
  n_req integer;
  n_part integer;
  n_total integer := 0;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '발주를 취소할 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '취소할 발주서를 선택하세요.'; end if;
  for oid in select distinct x from unnest(p_order_ids) x order by x loop
    select * into o from public.orders where id=oid for update; -- 출고요청 등록(create_dispatch_request)과 같은 잠금
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if exists(select from public.mes_order_cancellations where order_id=oid) then done := done || to_jsonb(o.order_no); continue; end if;
    line_ids := coalesce((select array_agg(l.id) from public.order_lines l where l.order_id=oid), '{}');
    -- 출고 처리와 겹치지 않게 출고요청을 먼저 잠근 뒤 상태를 본다
    perform 1 from public.dispatch_requests r
      where r.id in (select i.request_id from public.dispatch_request_items i where i.line_id = any(line_ids)) order by r.id for update;
    if o.shipment_status='shipped'
       or exists(select from public.dispatch_request_items i join public.dispatch_requests r on r.id=i.request_id
                  where i.line_id = any(line_ids) and r.status='dispatched') then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '이미 출고완료된 품목이 있음'); continue;
    end if;
    n_req := 0; n_part := 0; removed := '[]'::jsonb;
    for d in select r.id, r.status,
        exists(select from public.dispatch_request_items i2 where i2.request_id=r.id and not i2.line_id = any(line_ids)) as shared
      from public.dispatch_requests r
      where r.status in ('requested','confirmed')
        and r.id in (select i.request_id from public.dispatch_request_items i where i.line_id = any(line_ids)) loop
      if d.shared then
        -- 다른 발주서와 묶인 출고요청: 이 발주서 품목만 뺀다(나머지는 그대로 출고)
        removed := removed || coalesce((select jsonb_agg(jsonb_build_object('request_id', d.id, 'line_id', i.line_id, 'qty', i.qty))
          from public.dispatch_request_items i where i.request_id=d.id and i.line_id = any(line_ids)), '[]'::jsonb);
        delete from public.dispatch_request_additions where request_id=d.id and line_id = any(line_ids);
        delete from public.dispatch_request_items where request_id=d.id and line_id = any(line_ids);
        n_part := n_part+1;
      else
        update public.dispatch_requests set status='cancelled', cancelled_at=now(), cancelled_by=actor where id=d.id;
        insert into public.dispatch_status_history(request_id,old_status,new_status,reason,changed_by)
          values(d.id, d.status, 'cancelled', '발주 취소('||o.order_no||')', actor);
        n_req := n_req+1;
      end if;
    end loop;
    insert into public.mes_order_cancellations(order_id, cancelled_by) values(oid, actor);
    insert into public.mes_order_cancel_log(order_id, action, actor, detail) values(oid, 'cancel', actor, jsonb_build_object(
      'dispatch_cancelled', n_req, 'dispatch_partial', n_part, 'removed_items', removed,
      'ready_lines', (select count(*) from public.mes_line_ready y where y.line_id = any(line_ids))));
    n_total := n_total + n_req + n_part;
    done := done || to_jsonb(o.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed, 'dispatch_cancelled', n_total);
end;
$$;

-- 취소 해제(작업지시된 상태로 되돌림). 취소된 출고요청은 되살리지 않는다.
create or replace function public.restore_mes_orders(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  o public.orders;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '발주 취소를 해제할 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '취소를 해제할 발주서를 선택하세요.'; end if;
  for oid in select distinct x from unnest(p_order_ids) x order by x loop
    select * into o from public.orders where id=oid for update;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    delete from public.mes_order_cancellations where order_id=oid;
    if found then insert into public.mes_order_cancel_log(order_id, action, actor) values(oid, 'restore', actor); end if;
    done := done || to_jsonb(o.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;
revoke all on function public.cancel_mes_orders(uuid[]), public.restore_mes_orders(uuid[]) from public, anon;
grant execute on function public.cancel_mes_orders(uuid[]), public.restore_mes_orders(uuid[]) to authenticated;

-- 취소된 발주서는 수정·출고 처리·완료 체크·출고요청을 할 수 없게(다른 PC에 예전 화면이 열려 있어도 막힘)
create or replace function public.guard_mes_order_cancelled() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  blocked boolean;
begin
  if tg_table_name='orders' then
    blocked := exists(select from public.mes_order_cancellations c where c.order_id=new.id);
  elsif tg_table_name='dispatch_requests' then
    if not (old.status in ('cancelled','rejected') and new.status not in ('cancelled','rejected')) then return new; end if;
    blocked := exists(select from public.dispatch_request_items i join public.order_lines l on l.id=i.line_id
      join public.mes_order_cancellations c on c.order_id=l.order_id where i.request_id=new.id);
  else -- dispatch_request_items, mes_line_ready
    blocked := exists(select from public.order_lines l join public.mes_order_cancellations c on c.order_id=l.order_id where l.id=new.line_id);
  end if;
  if blocked then raise exception '취소된 발주서입니다. 발주서 조회에서 취소를 해제한 뒤 진행하세요.'; end if;
  return new;
end;
$$;
revoke all on function public.guard_mes_order_cancelled() from public, anon, authenticated;
drop trigger if exists mes_order_cancelled_guard on public.orders;
create trigger mes_order_cancelled_guard before update on public.orders
  for each row execute function public.guard_mes_order_cancelled();
drop trigger if exists mes_order_cancelled_guard on public.dispatch_requests;
create trigger mes_order_cancelled_guard before update of status on public.dispatch_requests
  for each row execute function public.guard_mes_order_cancelled();
drop trigger if exists mes_order_cancelled_guard on public.dispatch_request_items;
create trigger mes_order_cancelled_guard before insert or update on public.dispatch_request_items
  for each row execute function public.guard_mes_order_cancelled();
drop trigger if exists mes_order_cancelled_guard on public.mes_line_ready;
create trigger mes_order_cancelled_guard before insert or update on public.mes_line_ready
  for each row execute function public.guard_mes_order_cancelled();

-- 발주서 수정 전후(mes_order_edit_history) → 바뀐 것만 [{label, before, after}]
create or replace function public.mes_order_edit_changes(p_before jsonb, p_after jsonb) returns jsonb
    language sql immutable
    set search_path to ''
    as $$
  with head as (
    select 0 as ln, k.n, k.label, coalesce(p_before->'order'->>k.key,'') as b, coalesce(p_after->'order'->>k.key,'') as a
    from (values (1,'customer','거래처'),(2,'project','프로젝트'),(3,'due_date','납기일자'),(4,'site_address','현장주소'),(5,'freight_terms','운임부담'),
      (6,'customer_contact','거래처 담당자'),(7,'our_contact','당사 담당자'),(8,'order_remark','비고'),(9,'special_note','특이사항')) k(n,key,label)
  ), pair as (
    select b.v as b, a.v as a, coalesce((a.v->>'line_no')::int,(b.v->>'line_no')::int) as ln
    from (select v from jsonb_array_elements(coalesce(p_before->'lines','[]'::jsonb)) v) b
    full join (select v from jsonb_array_elements(coalesce(p_after->'lines','[]'::jsonb)) v) a on a.v->>'id'=b.v->>'id'
  ), txt as (
    select p.*, ln||'번 '||coalesce(a->>'item_name', b->>'item_name','') as name,
      case when b is not null then concat_ws(' ', nullif(b->>'spec',''), trim_scale((b->>'order_qty')::numeric)::text||coalesce(b->>'order_unit','')) end as bt,
      case when a is not null then concat_ws(' ', nullif(a->>'spec',''), trim_scale((a->>'order_qty')::numeric)::text||coalesce(a->>'order_unit','')) end as at
    from pair p
  ), line as (
    select ln, 0 as n, name||case when b is null then ' 추가' else ' 삭제' end as label, coalesce(bt,'') as b, coalesce(at,'') as a from txt where b is null or a is null
    union all
    select t.ln, k.n, t.name||' '||k.label,
      case k.key when 'order_qty' then trim_scale((t.b->>'order_qty')::numeric)::text||coalesce(t.b->>'order_unit','') else coalesce(t.b->>k.key,'') end,
      case k.key when 'order_qty' then trim_scale((t.a->>'order_qty')::numeric)::text||coalesce(t.a->>'order_unit','') else coalesce(t.a->>k.key,'') end
    from txt t cross join (values (1,'item_name','품목명'),(2,'spec','규격'),(3,'thickness','두께'),(4,'treatment','표면처리'),(5,'order_qty','수량'),(6,'item_weight','중량'),(7,'item_note','적요')) k(n,key,label)
    where t.b is not null and t.a is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('label',label,'before',b,'after',a) order by ln, n), '[]'::jsonb)
  from (select * from head union all select * from line) x where x.b is distinct from x.a;
$$;
revoke all on function public.mes_order_edit_changes(jsonb,jsonb) from public, anon, authenticated;

-- 운영 대시보드 알림: 최근 p_days일의 취소·취소 해제·작업지시 취소·수정(새것부터 최대 100건). 등록된 계정은 모두 볼 수 있다(단가는 없음).
create or replace function public.list_mes_order_alerts(p_days integer default 30) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  since timestamp with time zone := now() - make_interval(days => least(greatest(coalesce(p_days,30),1),365));
  result jsonb;
begin
  if not exists(select from public.profiles where user_id=auth.uid()) then raise exception '알림을 볼 권한이 없습니다.'; end if;
  with ev as (
    -- 작업지시된 발주서의 취소·취소 해제
    select 'c'||c.id as id, c.action as kind, c.acted_at as at, c.actor, o.id as order_id, null::uuid as sales_order_id,
      o.order_no, o.customer, o.project, '[]'::jsonb as changes, c.detail - 'removed_items' as detail
    from public.mes_order_cancel_log c join public.orders o on o.id=c.order_id where c.acted_at >= since
    union all
    -- 작업지시 전 발주서의 취소(remove)·취소 해제(restore), 작업지시 취소(return)
    select 'h'||h.id, case h.action when 'remove' then 'cancel' else h.action end, h.acted_at, h.actor, null, s.id,
      s.order_no, s.header->>'customer', s.header->>'project', '[]'::jsonb, '{}'::jsonb
    from public.mes_work_plan_history h join public.mes_sales_orders s on s.id=h.sales_order_id
    where h.action in ('remove','restore','return') and h.acted_at >= since
    union all
    select 'e'||e.id, 'edit', e.edited_at, e.actor, o.id, null, o.order_no, o.customer, o.project,
      public.mes_order_edit_changes(e.before, e.after), '{}'::jsonb
    from public.mes_order_edit_history e join public.orders o on o.id=e.order_id where e.edited_at >= since
  ), top as (
    select * from ev where kind<>'edit' or jsonb_array_length(changes)>0 order by at desc, id limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'at',t.at,'by',coalesce(nullif(p.display_name,''),'이름 없음'),
      'order_id',t.order_id,'sales_order_id',t.sales_order_id,'order_no',t.order_no,'customer',coalesce(t.customer,''),'project',coalesce(t.project,''),
      'changes',t.changes,'detail',t.detail) order by t.at desc, t.id), '[]'::jsonb) into result
  from top t left join public.profiles p on p.user_id=t.actor;
  return result;
end;
$$;
revoke all on function public.list_mes_order_alerts(integer) from public, anon;
grant execute on function public.list_mes_order_alerts(integer) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261216120000_finish_moves.sql =====================
-- 후처리 관리(2026-12-16, 사용자 요청): 도금·도장 품목을 보내고 받는 기록
--   보낼 품목 → 보내기(업체·수량·날짜) → 나가 있음 → 입고(나눠서 가능) → 입고 완료
-- 예전 외주 반출·입고(mes_outsource_moves)는 공정이 지정된 품목에서만 움직여 공정 등록 폐지 뒤로는 쓸 수 없다. 그 표·함수는 그대로 둔다.
-- 도금/도장 구분은 화면에서 품목명으로 자동 판단하고(src/finish.ts), 사람이 바꾼 것만 mes_finish_kinds에 남긴다.
-- 완료 체크·출고에는 영향을 주지 않는다. 기존 함수·표는 바꾸지 않는다(새 표 3개, 함수, 트리거 1개만 추가).
-- 권한: 보내기·입고 = 관리자, 생산관리, 출하 담당자(dispatch_handlers). 보기 = 등록된 계정 모두.

-- 사람이 정한 후처리 구분(없으면 화면의 자동 판단)
create table if not exists public.mes_finish_kinds (
    line_id uuid primary key references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint','none')),
    set_by uuid not null references auth.users(id),
    set_at timestamp with time zone not null default now()
);
-- 보낸 기록
create table if not exists public.mes_finish_shipments (
    id uuid primary key default gen_random_uuid(),
    line_id uuid not null references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint')),
    vendor text not null check (char_length(vendor) between 1 and 60),
    qty numeric not null check (qty > 0),
    sent_on date not null,
    note text not null default '' check (char_length(note) <= 500),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_shipments_line_idx on public.mes_finish_shipments(line_id);
-- 받은 기록(한 번 보낸 것을 나눠서 받을 수 있음)
create table if not exists public.mes_finish_receipts (
    id uuid primary key default gen_random_uuid(),
    shipment_id uuid not null references public.mes_finish_shipments(id) on delete cascade,
    qty numeric not null check (qty > 0),
    received_on date not null,
    note text not null default '' check (char_length(note) <= 500),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_receipts_shipment_idx on public.mes_finish_receipts(shipment_id);
-- 읽기·쓰기 모두 아래 함수로만
alter table public.mes_finish_kinds enable row level security;
alter table public.mes_finish_shipments enable row level security;
alter table public.mes_finish_receipts enable row level security;
revoke all on public.mes_finish_kinds, public.mes_finish_shipments, public.mes_finish_receipts from anon, authenticated;

create or replace function public.can_manage_finish() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(select 1 from public.profiles where user_id=(select auth.uid()) and role in ('admin','production'))
      or exists(select 1 from public.dispatch_handlers where user_id=(select auth.uid()));
$$;

-- 아직 안 돌아온 수량
create or replace function public.mes_finish_left(p_shipment_id uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select s.qty - coalesce((select sum(r.qty) from public.mes_finish_receipts r where r.shipment_id=s.id and r.cancelled_at is null),0)
  from public.mes_finish_shipments s where s.id=p_shipment_id and s.cancelled_at is null;
$$;

-- 후처리 구분 바꾸기. p_kind = plate | paint | none | null(자동 판단으로 되돌림)
create or replace function public.set_mes_finish_kind(p_line_ids uuid[], p_kind text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리 구분을 바꿀 권한이 없습니다.'; end if;
  if p_line_ids is null or cardinality(p_line_ids) not between 1 and 500 then raise exception '품목을 선택하세요.'; end if;
  if p_kind is null then
    delete from public.mes_finish_kinds where line_id = any(p_line_ids);
  else
    if p_kind not in ('plate','paint','none') then raise exception '후처리 구분이 올바르지 않습니다.'; end if;
    insert into public.mes_finish_kinds(line_id, kind, set_by)
      select l.id, p_kind, actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do update set kind=excluded.kind, set_by=excluded.set_by, set_at=now();
  end if;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 보내기. p_items = [{"line_id","kind","vendor","qty"}]. 하나라도 안 되면 전부 취소된다.
create or replace function public.send_mes_finish(p_items jsonb, p_sent_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  o public.orders;
  q numeric;
  away numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 보낼 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '보낼 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_sent_on is null or p_sent_on > current_date+1 then raise exception '보낸 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update; -- 같은 품목을 동시에 보내지 못하게
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    select * into o from public.orders where id=l.order_id;
    if exists(select from public.mes_order_cancellations c where c.order_id=o.id) then raise exception '% : 취소된 발주서입니다.', o.order_no; end if;
    if o.shipment_status='shipped' then raise exception '% : 이미 출고완료된 발주서입니다.', o.order_no; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '% %번 : 도금인지 도장인지 고르세요.', o.order_no, l.line_no; end if;
    if coalesce(trim(v->>'vendor'),'')='' then raise exception '% %번 : 업체를 고르세요.', o.order_no, l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' then raise exception '% %번 : 수량을 확인하세요.', o.order_no, l.line_no; end if;
    away := coalesce((select sum(public.mes_finish_left(s.id)) from public.mes_finish_shipments s where s.line_id=l.id and s.cancelled_at is null),0);
    if away + q > l.order_qty then
      raise exception '% %번 % : 주문 %개 중 이미 %개가 나가 있어 %개를 더 보낼 수 없습니다.', o.order_no, l.line_no, l.item_name, trim_scale(l.order_qty::numeric), trim_scale(away), trim_scale(q);
    end if;
    insert into public.mes_finish_shipments(line_id, kind, vendor, qty, sent_on, note, created_by)
      values(l.id, v->>'kind', trim(v->>'vendor'), q, p_sent_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고. p_items = [{"shipment_id","qty"}]. 취소된 발주서 것도 물건은 돌아오므로 받을 수 있다.
create or replace function public.receive_mes_finish(p_items jsonb, p_received_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  s public.mes_finish_shipments;
  q numeric;
  rest numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 입고할 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '입고할 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_received_on is null or p_received_on > current_date+1 then raise exception '받은 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'shipment_id' loop
    select * into s from public.mes_finish_shipments where id=(v->>'shipment_id')::uuid for update;
    if not found or s.cancelled_at is not null then raise exception '보낸 기록이 없습니다. 새로고침 후 다시 하세요.'; end if;
    if p_received_on < s.sent_on then raise exception '받은 날이 보낸 날(%)보다 빠릅니다.', s.sent_on; end if;
    q := (v->>'qty')::numeric;
    rest := public.mes_finish_left(s.id);
    if q is null or q<=0 or q::text='NaN' then raise exception '받은 수량을 확인하세요.'; end if;
    if q > rest then raise exception '남은 수량(%)보다 많이 입고할 수 없습니다.', trim_scale(rest); end if;
    insert into public.mes_finish_receipts(shipment_id, qty, received_on, note, created_by)
      values(s.id, q, p_received_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 잘못 보낸 기록 취소(입고한 것이 있으면 입고부터 취소)
create or replace function public.cancel_mes_finish(p_shipment_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '보내기를 취소할 권한이 없습니다.'; end if;
  if p_shipment_ids is null or cardinality(p_shipment_ids) not between 1 and 200 then raise exception '취소할 품목을 선택하세요.'; end if;
  perform 1 from public.mes_finish_shipments where id = any(p_shipment_ids) order by id for update;
  if exists(select from public.mes_finish_receipts r where r.shipment_id = any(p_shipment_ids) and r.cancelled_at is null) then
    raise exception '이미 입고한 수량이 있습니다. 입고를 먼저 취소하세요.';
  end if;
  update public.mes_finish_shipments set cancelled_at=now(), cancelled_by=actor where id = any(p_shipment_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 입고 취소(나가 있음으로 되돌림)
create or replace function public.cancel_mes_finish_receipts(p_receipt_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x record;
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '입고를 취소할 권한이 없습니다.'; end if;
  if p_receipt_ids is null or cardinality(p_receipt_ids) not between 1 and 200 then raise exception '취소할 입고를 선택하세요.'; end if;
  perform 1 from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) order by l.id for update;
  update public.mes_finish_receipts set cancelled_at=now(), cancelled_by=actor where id = any(p_receipt_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  -- 입고한 뒤 다시 보낸 품목이면, 되돌렸을 때 나가 있는 수량이 주문 수량을 넘을 수 있다
  for x in select l.id, l.item_name, l.order_qty,
      (select coalesce(sum(public.mes_finish_left(s2.id)),0) from public.mes_finish_shipments s2 where s2.line_id=l.id and s2.cancelled_at is null) as away
    from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) loop
    if x.away > x.order_qty then raise exception '% : 다시 보낸 기록이 있어 입고를 취소할 수 없습니다. 다시 보낸 것을 먼저 취소하세요.', x.item_name; end if;
  end loop;
  return n;
end;
$$;

-- 화면용 전체 목록. 취소한 기록은 빼고, 다 받은 지 p_days일이 지난 것도 뺀다.
--   보낸 수량 합계(sent)는 지난 것까지 모두 더해, 이미 다녀온 품목이 '보낼 품목'에 다시 나오지 않게 한다.
create or replace function public.list_mes_finish(p_days integer default 90) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  since date := current_date - least(greatest(coalesce(p_days,90),1),3650);
  result jsonb;
begin
  if not exists(select from public.profiles where user_id=auth.uid()) then raise exception '후처리 목록을 볼 권한이 없습니다.'; end if;
  with s as (
    select x.*, coalesce((select sum(r.qty) from public.mes_finish_receipts r where r.shipment_id=x.id and r.cancelled_at is null),0) as got,
      (select max(r.received_on) from public.mes_finish_receipts r where r.shipment_id=x.id and r.cancelled_at is null) as last_on
    from public.mes_finish_shipments x where x.cancelled_at is null
  )
  select jsonb_build_object(
    'can_manage', public.can_manage_finish(),
    'kinds', (select coalesce(jsonb_object_agg(k.line_id, k.kind),'{}'::jsonb) from public.mes_finish_kinds k),
    'sent', (select coalesce(jsonb_agg(jsonb_build_object('line_id',t.line_id,'kind',t.kind,'qty',t.qty)),'[]'::jsonb)
      from (select s.line_id, s.kind, sum(s.qty) as qty from s group by s.line_id, s.kind) t),
    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'kind',s.kind,'vendor',s.vendor,'qty',s.qty,'got',s.got,
        'sent_on',s.sent_on,'last_on',s.last_on,'note',s.note,'by',coalesce(p.display_name,''),
        'receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'qty',r.qty,'received_on',r.received_on,'note',r.note,'by',coalesce(p2.display_name,'')) order by r.received_on, r.created_at),'[]'::jsonb)
          from public.mes_finish_receipts r left join public.profiles p2 on p2.user_id=r.created_by where r.shipment_id=s.id and r.cancelled_at is null)
      ) order by s.sent_on, s.created_at, s.id),'[]'::jsonb)
      from s left join public.profiles p on p.user_id=s.created_by where s.got < s.qty or s.last_on >= since)
  ) into result;
  return result;
end;
$$;

-- 후처리 나가 있는 품목은 작업지시 취소·품목 삭제·발주서 삭제로 사라지지 않게 막는다
create or replace function public.guard_mes_finish_away() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if exists(select from public.mes_finish_shipments s where s.line_id=old.id and s.cancelled_at is null and public.mes_finish_left(s.id) > 0) then
    raise exception '후처리 나가 있는 품목이 있습니다(%). 후처리 관리에서 입고하거나 보내기를 취소한 뒤 하세요.', old.item_name;
  end if;
  return old;
end;
$$;
drop trigger if exists mes_finish_away_guard on public.order_lines;
create trigger mes_finish_away_guard before delete on public.order_lines
  for each row execute function public.guard_mes_finish_away();

revoke all on function public.can_manage_finish(), public.mes_finish_left(uuid), public.set_mes_finish_kind(uuid[],text), public.send_mes_finish(jsonb,date,text),
  public.receive_mes_finish(jsonb,date,text), public.cancel_mes_finish(uuid[]), public.cancel_mes_finish_receipts(uuid[]), public.list_mes_finish(integer),
  public.guard_mes_finish_away() from public, anon, authenticated;
grant execute on function public.can_manage_finish(), public.set_mes_finish_kind(uuid[],text), public.send_mes_finish(jsonb,date,text),
  public.receive_mes_finish(jsonb,date,text), public.cancel_mes_finish(uuid[]), public.cancel_mes_finish_receipts(uuid[]), public.list_mes_finish(integer) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261217090000_dispatch_unload_type.sql =====================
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

-- ===================== 20261218090000_stock.sql =====================
-- 재고관리(2026-12-18, 사용자 선택 시안 C: docs/mockup/inventory.html)
-- 관리 대상: 완제품·구매품. 같은 품목 기준: 품목명 + 규격 + 단위(발주서에 품목 코드가 없어서).
-- 흐름:
--   1) 작업지시할 때 화면이 재고를 보고 "재고 N 사용 → 생산 M"으로 나눠 작업지시 계획(line_plan)의 stockUse에 담아 보낸다.
--      instruct_mes_work_order는 그대로 두고, 작업지시 기록(mes_production_approvals)이 생길 때 트리거가 재고를 "예약"한다.
--      임시저장 발주서는 작업지시가 안 되므로 예약도 없다(사용자 요청).
--   2) 출고요청이 출고완료되면 예약해 둔 수량부터 재고에서 자동 차감(출고 기록).
--   3) 발주 취소 → 남은 예약을 풀고, 취소 되돌리기 → 재고가 되면 다시 예약.
--   4) 취소된 발주서의 완료 품목은 "입고 대기"로 보여주고 사람이 확인해 입고(자동 입고 안 함).
-- 재고 수량 = 입출고 기록(mes_stock_moves) 합계. 가용 = 재고 − 예약(남은 것).
-- 기존 표는 바꾸지 않고 표 3개·함수·트리거만 더한다. 이카운트로 보내지 않는다.

create or replace function public.mes_stock_norm(p text) returns text
    language sql immutable
    set search_path to ''
    as $$ select lower(regexp_replace(btrim(coalesce(p,'')), '\s+', ' ', 'g')) $$;

create table if not exists public.mes_stock_items (
    id uuid primary key default gen_random_uuid(),
    item_name text not null check (btrim(item_name) <> '' and length(item_name) <= 200),
    spec text not null default '' check (length(spec) <= 200),
    unit text not null check (unit in ('M','EA','SET')),
    kind text not null default '완제품' check (kind in ('완제품','구매품')),
    safety_qty numeric not null default 0 check (safety_qty >= 0 and safety_qty < 1000000000),
    note text not null default '' check (length(note) <= 500),
    active boolean not null default true,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create unique index if not exists mes_stock_items_key on public.mes_stock_items (public.mes_stock_norm(item_name), public.mes_stock_norm(spec), unit);

create table if not exists public.mes_stock_moves (
    id bigint generated always as identity primary key,
    item_id uuid not null references public.mes_stock_items(id) on delete restrict,
    qty numeric not null check (qty <> 0 and abs(qty) < 1000000000),
    move_type text not null check (move_type in ('in','out','adj')),
    reason text not null check (length(reason) between 1 and 50),
    ref text not null default '' check (length(ref) <= 200),
    memo text not null default '' check (length(memo) <= 500),
    line_id uuid references public.order_lines(id) on delete set null,
    dispatch_request_id uuid references public.dispatch_requests(id) on delete set null,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create index if not exists mes_stock_moves_item_idx on public.mes_stock_moves(item_id, created_at desc);
create index if not exists mes_stock_moves_at_idx on public.mes_stock_moves(created_at desc);
-- 취소 발주 잔량은 품목마다 한 번만 입고
create unique index if not exists mes_stock_moves_cancel_in on public.mes_stock_moves(line_id) where reason = '취소 발주 잔량';

-- 작업지시 때 재고에서 쓰기로 한 수량(예약). used_qty = 출고완료로 실제 빠진 양. released_at = 발주 취소로 풀림
create table if not exists public.mes_stock_allocations (
    line_id uuid primary key references public.order_lines(id) on delete cascade,
    item_id uuid not null references public.mes_stock_items(id) on delete restrict,
    qty numeric not null check (qty > 0),
    used_qty numeric not null default 0 check (used_qty >= 0),
    released_at timestamp with time zone,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now(),
    check (used_qty <= qty)
);
create index if not exists mes_stock_allocations_item_idx on public.mes_stock_allocations(item_id);

alter table public.mes_stock_items enable row level security;
alter table public.mes_stock_moves enable row level security;
alter table public.mes_stock_allocations enable row level security;
drop policy if exists mes_stock_items_read on public.mes_stock_items;
create policy mes_stock_items_read on public.mes_stock_items for select to authenticated using (true);
drop policy if exists mes_stock_moves_read on public.mes_stock_moves;
create policy mes_stock_moves_read on public.mes_stock_moves for select to authenticated using (true);
drop policy if exists mes_stock_allocations_read on public.mes_stock_allocations;
create policy mes_stock_allocations_read on public.mes_stock_allocations for select to authenticated using (true);
revoke all on public.mes_stock_items, public.mes_stock_moves, public.mes_stock_allocations from anon, authenticated;
grant select on public.mes_stock_items, public.mes_stock_moves, public.mes_stock_allocations to authenticated;

-- 품목 하나의 재고·예약·가용
create or replace function public.mes_stock_on_hand(p_item uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(sum(qty),0) from public.mes_stock_moves where item_id = p_item $$;
create or replace function public.mes_stock_reserved(p_item uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$ select coalesce(sum(qty - used_qty),0) from public.mes_stock_allocations where item_id = p_item and released_at is null $$;

-- 재고 현황(품목마다 재고·예약·가용·최근 움직임)
create or replace function public.list_mes_stock() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'item_name', i.item_name, 'spec', i.spec, 'unit', i.unit, 'kind', i.kind,
      'safety_qty', i.safety_qty, 'note', i.note, 'active', i.active,
      'on_hand', coalesce(m.q, 0), 'reserved', coalesce(a.r, 0),
      'last_at', m.last_at, 'last_type', lm.move_type, 'last_qty', lm.qty, 'last_reason', lm.reason)
      order by i.kind, i.item_name, i.spec), '[]'::jsonb)
    from public.mes_stock_items i
    left join (select item_id, sum(qty) q, max(created_at) last_at from public.mes_stock_moves group by item_id) m on m.item_id = i.id
    left join (select item_id, sum(qty - used_qty) r from public.mes_stock_allocations where released_at is null group by item_id) a on a.item_id = i.id
    left join lateral (select move_type, qty, reason from public.mes_stock_moves x where x.item_id = i.id order by created_at desc, id desc limit 1) lm on true
   where auth.uid() is not null
$$;

-- 품목 등록·수정(관리자·생산관리·영업)
create or replace function public.save_mes_stock_item(p_id uuid, p_item_name text, p_spec text, p_unit text, p_kind text, p_safety_qty numeric, p_note text, p_active boolean) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_id uuid;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if btrim(coalesce(p_item_name,'')) = '' then raise exception '품목명을 입력하세요.'; end if;
  if upper(btrim(coalesce(p_unit,''))) not in ('M','EA','SET') then raise exception '단위는 M·EA·SET 중 하나입니다.'; end if;
  if p_kind not in ('완제품','구매품') then raise exception '구분은 완제품 또는 구매품입니다.'; end if;
  if p_id is null then
    if exists(select from public.mes_stock_items where public.mes_stock_norm(item_name)=public.mes_stock_norm(p_item_name)
               and public.mes_stock_norm(spec)=public.mes_stock_norm(p_spec) and unit=upper(btrim(p_unit))) then
      raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
    end if;
    insert into public.mes_stock_items(item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (btrim(p_item_name), btrim(coalesce(p_spec,'')), upper(btrim(p_unit)), p_kind, coalesce(p_safety_qty,0), btrim(coalesce(p_note,'')), coalesce(p_active,true), actor)
    returning id into v_id;
  else
    -- 이름·규격·단위는 기록이 없을 때만 바꿀 수 있음(예약·입출고가 엉키지 않게)
    if exists(select from public.mes_stock_items i where i.id = p_id and (public.mes_stock_norm(i.item_name)<>public.mes_stock_norm(p_item_name) or public.mes_stock_norm(i.spec)<>public.mes_stock_norm(p_spec) or i.unit<>upper(btrim(p_unit))))
       and (exists(select from public.mes_stock_moves where item_id=p_id) or exists(select from public.mes_stock_allocations where item_id=p_id)) then
      raise exception '입출고 기록이 있는 품목은 품목명·규격·단위를 바꿀 수 없습니다.';
    end if;
    update public.mes_stock_items set item_name=btrim(p_item_name), spec=btrim(coalesce(p_spec,'')), unit=upper(btrim(p_unit)), kind=p_kind,
      safety_qty=coalesce(p_safety_qty,0), note=btrim(coalesce(p_note,'')), active=coalesce(p_active,true)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception '품목이 없습니다.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
end;
$$;

-- 입고·출고·조정 기록. 조정은 p_qty = 세어 본 실제 수량(차이만큼 기록).
-- 출고는 가용(재고 − 예약)을 넘을 수 없음. p_line_id는 취소 발주 잔량 입고 때만.
create or replace function public.record_mes_stock_move(p_item_id uuid, p_type text, p_qty numeric, p_reason text, p_ref text, p_memo text, p_line_id uuid default null) returns bigint
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_on numeric; v_res numeric; v_delta numeric; v_id bigint;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고를 기록할 권한이 없습니다.'; end if;
  if p_type not in ('in','out','adj') then raise exception '잘못된 요청입니다.'; end if;
  if p_qty is null or p_qty < 0 or p_qty >= 1000000000 or (p_type <> 'adj' and p_qty = 0) then raise exception '수량을 확인하세요.'; end if;
  if btrim(coalesce(p_reason,'')) = '' then raise exception '사유를 고르세요.'; end if;
  perform 1 from public.mes_stock_items where id = p_item_id for update;
  if not found then raise exception '재고 품목이 없습니다.'; end if;
  v_on := public.mes_stock_on_hand(p_item_id);
  v_res := public.mes_stock_reserved(p_item_id);
  v_delta := case p_type when 'in' then p_qty when 'out' then -p_qty else p_qty - v_on end;
  if v_delta = 0 then raise exception '실제 수량이 지금 재고와 같습니다(바뀐 것 없음).'; end if;
  if p_type = 'out' and p_qty > v_on - v_res then
    raise exception '가용 재고(재고 % − 예약 %)보다 많이 출고할 수 없습니다.', trim_scale(v_on), trim_scale(v_res);
  end if;
  if p_line_id is not null then
    if p_type <> 'in' or btrim(p_reason) <> '취소 발주 잔량' then raise exception '잘못된 요청입니다.'; end if;
    if not exists(select from public.order_lines l join public.mes_order_cancellations c on c.order_id = l.order_id where l.id = p_line_id) then
      raise exception '취소된 발주서의 품목이 아닙니다.';
    end if;
  end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, line_id, created_by)
  values (p_item_id, v_delta, p_type, btrim(p_reason), btrim(coalesce(p_ref,'')), btrim(coalesce(p_memo,'')), p_line_id, actor)
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception '이미 재고로 넣은 품목입니다.';
end;
$$;

-- 작업지시 → 재고 예약. line_plan[i].stockUse 를 읽어 같은 줄 번호의 작업지시 품목에 예약.
-- 재고 품목은 품목명·규격·단위로 찾는다. 가용보다 많으면 작업지시 전체가 취소된다(다시 불러와 고치게).
create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    select id into v_item from public.mes_stock_items
     where public.mes_stock_norm(item_name)=public.mes_stock_norm(l.item_name)
       and public.mes_stock_norm(spec)=public.mes_stock_norm(l.spec) and unit = upper(l.order_unit)
     for update;
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
    -- 전부 재고로 채우면 만들 것이 없으므로 바로 완료(출고 가능)로 표시
    if v_use >= l.order_qty then
      insert into public.mes_line_ready(line_id, ready_at, ready_by) values (l.id, now(), new.approved_by) on conflict (line_id) do nothing;
    end if;
  end loop;
  return new;
end;
$$;
drop trigger if exists mes_stock_allocate_on_instruct on public.mes_production_approvals;
create trigger mes_stock_allocate_on_instruct
  after insert on public.mes_production_approvals
  for each row execute function public.mes_stock_allocate_on_instruct();

-- 출고완료 → 예약해 둔 수량부터 재고에서 차감(출고 기록)
create or replace function public.mes_stock_consume_on_dispatch() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r record; v_take numeric;
begin
  if new.status = 'dispatched' and old.status is distinct from 'dispatched' then
    for r in
      select a.line_id, a.item_id, a.qty - a.used_qty as left_qty, i.qty as sent, o.order_no, o.customer
        from public.dispatch_request_items i
        join public.mes_stock_allocations a on a.line_id = i.line_id and a.released_at is null and a.qty > a.used_qty
        join public.order_lines l on l.id = i.line_id
        join public.orders o on o.id = l.order_id
       where i.request_id = new.id
       order by a.item_id
       for update of a
    loop
      v_take := least(r.left_qty, r.sent);
      if v_take <= 0 then continue; end if;
      update public.mes_stock_allocations set used_qty = used_qty + v_take where line_id = r.line_id;
      insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, line_id, dispatch_request_id, created_by)
      values (r.item_id, -v_take, 'out', '출고완료', concat_ws(' ', r.order_no, r.customer), r.line_id, new.id, coalesce(new.dispatched_by, auth.uid()));
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists mes_stock_consume_on_dispatch on public.dispatch_requests;
create trigger mes_stock_consume_on_dispatch
  after update of status on public.dispatch_requests
  for each row execute function public.mes_stock_consume_on_dispatch();

-- 발주 취소 → 남은 예약 풀기 / 취소 되돌리기 → 재고가 되면 다시 예약
create or replace function public.mes_stock_release_on_cancel() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r record;
begin
  if tg_op = 'INSERT' then
    update public.mes_stock_allocations a set released_at = now()
     where a.released_at is null and a.line_id in (select id from public.order_lines where order_id = new.order_id);
    return new;
  end if;
  for r in select a.* from public.mes_stock_allocations a join public.order_lines l on l.id = a.line_id
            where l.order_id = old.order_id and a.released_at is not null order by a.item_id loop
    perform 1 from public.mes_stock_items where id = r.item_id for update;
    if public.mes_stock_on_hand(r.item_id) - public.mes_stock_reserved(r.item_id) >= r.qty - r.used_qty then
      update public.mes_stock_allocations set released_at = null where line_id = r.line_id;
    end if;
  end loop;
  return old;
end;
$$;
drop trigger if exists mes_stock_release_on_cancel on public.mes_order_cancellations;
create trigger mes_stock_release_on_cancel
  after insert or delete on public.mes_order_cancellations
  for each row execute function public.mes_stock_release_on_cancel();

-- 입고 대기: 취소된 발주서에서 완료 체크된 품목(아직 출고 안 된 만큼, 재고에서 쓴 몫은 뺌). 아직 넣지 않은 것만.
create or replace function public.list_mes_stock_cancel_candidates() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(x order by x->>'cancelled_at' desc, (x->>'line_no')::int), '[]'::jsonb) from (
    select jsonb_build_object(
      'line_id', l.id, 'line_no', l.line_no, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'cancelled_at', c.cancelled_at,
      'qty', greatest(l.order_qty - coalesce(a.qty,0) - greatest(coalesce(d.sent,0) - coalesce(a.used_qty,0), 0), 0),
      'item_id', (select s.id from public.mes_stock_items s where public.mes_stock_norm(s.item_name)=public.mes_stock_norm(l.item_name)
                   and public.mes_stock_norm(s.spec)=public.mes_stock_norm(l.spec) and s.unit=upper(l.order_unit))) x
      from public.mes_order_cancellations c
      join public.orders o on o.id = c.order_id
      join public.order_lines l on l.order_id = o.id
      join public.mes_line_ready rd on rd.line_id = l.id
      left join public.mes_stock_allocations a on a.line_id = l.id
      left join (select i.line_id, sum(i.qty) sent from public.dispatch_request_items i join public.dispatch_requests r on r.id = i.request_id
                  where r.status = 'dispatched' group by i.line_id) d on d.line_id = l.id
     where auth.uid() is not null
       and not exists(select from public.mes_stock_moves m where m.line_id = l.id and m.reason = '취소 발주 잔량')
       and not exists(select from public.mes_ui_settings u where u.key = 'stock_cancel_skip:'||l.id::text)
  ) t where (x->>'qty')::numeric > 0
$$;

-- 입고 대기에서 "넣지 않음"(재고로 안 넣기로 함) 표시
create or replace function public.skip_mes_stock_cancel_candidate(p_line_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '권한이 없습니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('stock_cancel_skip:'||p_line_id::text, 'true'::jsonb, auth.uid(), now())
  on conflict (key) do nothing;
end;
$$;

revoke all on function public.mes_stock_norm(text) from public, anon;
revoke all on function public.mes_stock_on_hand(uuid) from public, anon;
revoke all on function public.mes_stock_reserved(uuid) from public, anon;
revoke all on function public.list_mes_stock() from public, anon;
revoke all on function public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean) from public, anon;
revoke all on function public.record_mes_stock_move(uuid, text, numeric, text, text, text, uuid) from public, anon;
revoke all on function public.list_mes_stock_cancel_candidates() from public, anon;
revoke all on function public.skip_mes_stock_cancel_candidate(uuid) from public, anon;
revoke all on function public.mes_stock_allocate_on_instruct() from public, anon, authenticated;
revoke all on function public.mes_stock_consume_on_dispatch() from public, anon, authenticated;
revoke all on function public.mes_stock_release_on_cancel() from public, anon, authenticated;
grant execute on function public.mes_stock_norm(text) to authenticated;
grant execute on function public.mes_stock_on_hand(uuid) to authenticated;
grant execute on function public.mes_stock_reserved(uuid) to authenticated;
grant execute on function public.list_mes_stock() to authenticated;
grant execute on function public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean) to authenticated;
grant execute on function public.record_mes_stock_move(uuid, text, numeric, text, text, text, uuid) to authenticated;
grant execute on function public.list_mes_stock_cancel_candidates() to authenticated;
grant execute on function public.skip_mes_stock_cancel_candidate(uuid) to authenticated;

-- ===================== 20261218120000_stock_item_code.sql =====================
-- 품목관리(재고관리 하위 메뉴, 2026-12-18 사용자 요청: "재고는 품목 코드로 관리해야 한다")
-- 재고 품목(mes_stock_items)에 이카운트 품목코드(ecount_products.prod_cd)를 붙인다.
--   - 코드가 있는 재고 품목: 품목명·규격은 이카운트 품목 목록 값으로 저장, 같은 품목 기준 = 품목코드 + 단위.
--   - 코드가 없는 재고 품목(예전에 이름으로 만든 것): 지금처럼 품목명 + 규격 + 단위로 찾는다. 품목관리에서 코드를 연결할 수 있다.
--   - 발주서 품목의 코드는 발주서(mes_sales_orders.lines[i].code)에서 읽는다. 00073(기타품목)은 코드로 보지 않는다.
-- 앞 migration(20261218090000_stock.sql)의 함수 4개(list_mes_stock, save_mes_stock_item, 작업지시 예약 트리거, 입고 대기)를 바꾼다.
-- 이카운트 품목 목록은 읽기만 한다(이카운트로 보내지 않음).

alter table public.mes_stock_items add column if not exists item_code text
  check (item_code is null or (btrim(item_code) <> '' and length(item_code) <= 20));

-- 같은 품목 기준: 코드 있는 것은 코드, 코드 없는 것은 품목명·규격·단위
drop index if exists public.mes_stock_items_key;
create unique index if not exists mes_stock_items_code_key on public.mes_stock_items (upper(item_code)) where item_code is not null;
create unique index if not exists mes_stock_items_key on public.mes_stock_items (public.mes_stock_norm(item_name), public.mes_stock_norm(spec), unit) where item_code is null;

-- 발주서 품목(코드·품목명·규격·단위)에 맞는 재고 품목 찾기
--   코드가 있으면(00073 제외): 같은 코드 + 같은 단위. 없으면 코드 없는 재고 품목 중 품목명·규격·단위가 같은 것.
--   코드가 없으면: 품목명·규격·단위가 같은 것.
create or replace function public.mes_stock_match(p_code text, p_name text, p_spec text, p_unit text) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$
  select s.id from public.mes_stock_items s
   where s.unit = upper(btrim(coalesce(p_unit,'')))
     and (
       (nullif(btrim(coalesce(p_code,'')),'') is not null and btrim(p_code) <> '00073' and upper(s.item_code) = upper(btrim(p_code)))
       or ((s.item_code is null or nullif(btrim(coalesce(p_code,'')),'') is null or btrim(p_code) = '00073')
           and public.mes_stock_norm(s.item_name) = public.mes_stock_norm(p_name)
           and public.mes_stock_norm(s.spec) = public.mes_stock_norm(p_spec)))
   order by (upper(s.item_code) is not distinct from upper(btrim(coalesce(p_code,'')))) desc, (s.item_code is null) desc
   limit 1
$$;

-- 재고 현황: item_code 추가
create or replace function public.list_mes_stock() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'item_code', i.item_code, 'item_name', i.item_name, 'spec', i.spec, 'unit', i.unit, 'kind', i.kind,
      'safety_qty', i.safety_qty, 'note', i.note, 'active', i.active,
      'on_hand', coalesce(m.q, 0), 'reserved', coalesce(a.r, 0),
      'moves', coalesce(m.n, 0),
      'last_at', m.last_at, 'last_type', lm.move_type, 'last_qty', lm.qty, 'last_reason', lm.reason)
      order by i.kind, i.item_name, i.spec), '[]'::jsonb)
    from public.mes_stock_items i
    left join (select item_id, sum(qty) q, count(*) n, max(created_at) last_at from public.mes_stock_moves group by item_id) m on m.item_id = i.id
    left join (select item_id, sum(qty - used_qty) r from public.mes_stock_allocations where released_at is null group by item_id) a on a.item_id = i.id
    left join lateral (select move_type, qty, reason from public.mes_stock_moves x where x.item_id = i.id order by created_at desc, id desc limit 1) lm on true
   where auth.uid() is not null
$$;

-- 품목 등록·수정(품목코드 추가). 코드가 있으면 품목명·규격은 이카운트 품목 목록 값으로 저장.
drop function if exists public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean);
create or replace function public.save_mes_stock_item(p_id uuid, p_item_code text, p_item_name text, p_spec text, p_unit text, p_kind text, p_safety_qty numeric, p_note text, p_active boolean) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_id uuid;
  v_code text := nullif(btrim(coalesce(p_item_code,'')),'');
  v_name text := btrim(coalesce(p_item_name,''));
  v_spec text := btrim(coalesce(p_spec,''));
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  old public.mes_stock_items;
  used boolean := false;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if v_unit not in ('M','EA','SET') then raise exception '단위는 M·EA·SET 중 하나입니다.'; end if;
  if p_kind not in ('완제품','구매품') then raise exception '구분은 완제품 또는 구매품입니다.'; end if;
  if p_safety_qty is not null and (p_safety_qty < 0 or p_safety_qty >= 1000000000) then raise exception '안전재고를 확인하세요.'; end if;
  if v_code = '00073' then raise exception '00073(기타품목)은 재고 품목코드로 쓸 수 없습니다.'; end if;
  if v_code is not null then
    select p.prod_cd, p.prod_des, coalesce(p.size_des,'') into v_code, v_name, v_spec
      from public.ecount_products p where lower(p.prod_cd) = lower(v_code);
    if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', p_item_code; end if;
    if exists(select from public.mes_stock_items where upper(item_code) = upper(v_code) and id is distinct from p_id) then
      raise exception '이미 등록된 품목코드입니다: %', v_code;
    end if;
  else
    if v_name = '' then raise exception '품목명을 입력하세요.'; end if;
    if exists(select from public.mes_stock_items where item_code is null and id is distinct from p_id
               and public.mes_stock_norm(item_name)=public.mes_stock_norm(v_name) and public.mes_stock_norm(spec)=public.mes_stock_norm(v_spec) and unit=v_unit) then
      raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
    end if;
  end if;
  if p_id is null then
    insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (v_code, v_name, v_spec, v_unit, p_kind, coalesce(p_safety_qty,0), btrim(coalesce(p_note,'')), coalesce(p_active,true), actor)
    returning id into v_id;
  else
    select * into old from public.mes_stock_items where id = p_id for update;
    if not found then raise exception '품목이 없습니다.'; end if;
    used := exists(select from public.mes_stock_moves where item_id=p_id) or exists(select from public.mes_stock_allocations where item_id=p_id);
    if used then
      -- 입출고·예약 기록이 있으면: 단위는 못 바꿈, 붙은 코드는 못 바꿈(코드 없는 품목에 코드를 처음 붙이는 것은 됨)
      if old.unit <> v_unit then raise exception '입출고 기록이 있는 품목은 단위를 바꿀 수 없습니다.'; end if;
      if old.item_code is not null and upper(old.item_code) is distinct from upper(v_code) then
        raise exception '입출고 기록이 있는 품목은 품목코드를 바꾸거나 뺄 수 없습니다.';
      end if;
      if old.item_code is null and v_code is null
         and (public.mes_stock_norm(old.item_name)<>public.mes_stock_norm(v_name) or public.mes_stock_norm(old.spec)<>public.mes_stock_norm(v_spec)) then
        raise exception '입출고 기록이 있는 품목은 품목명·규격을 바꿀 수 없습니다(품목코드를 연결하면 코드 기준으로 바뀝니다).';
      end if;
    end if;
    update public.mes_stock_items set item_code=v_code, item_name=v_name, spec=v_spec, unit=v_unit, kind=p_kind,
      safety_qty=coalesce(p_safety_qty,0), note=btrim(coalesce(p_note,'')), active=coalesce(p_active,true)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 품목이 이미 있습니다(품목코드 또는 품목명·규격·단위).';
end;
$$;

-- 작업지시 → 재고 예약: 발주서 품목코드로 재고 품목을 찾는다(코드 없으면 품목명·규격·단위)
create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric; v_lines jsonb;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  select s.lines into v_lines from public.mes_sales_orders s where s.id = new.sales_order_id;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    v_item := public.mes_stock_match(v_lines->i->>'code', l.item_name, l.spec, l.order_unit);
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
    if v_use >= l.order_qty then
      insert into public.mes_line_ready(line_id, ready_at, ready_by) values (l.id, now(), new.approved_by) on conflict (line_id) do nothing;
    end if;
  end loop;
  return new;
end;
$$;

-- 입고 대기: 품목코드(item_code)를 함께 돌려주고, 재고 품목은 코드 기준으로 찾는다
create or replace function public.list_mes_stock_cancel_candidates() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(x order by x->>'cancelled_at' desc, (x->>'line_no')::int), '[]'::jsonb) from (
    select jsonb_build_object(
      'line_id', l.id, 'line_no', l.line_no, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'item_code', nullif(nullif(btrim(so.lines->(l.line_no-1)->>'code'),''),'00073'),
      'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'cancelled_at', c.cancelled_at,
      'qty', greatest(l.order_qty - coalesce(a.qty,0) - greatest(coalesce(d.sent,0) - coalesce(a.used_qty,0), 0), 0),
      'item_id', public.mes_stock_match(so.lines->(l.line_no-1)->>'code', l.item_name, l.spec, l.order_unit)) x
      from public.mes_order_cancellations c
      join public.orders o on o.id = c.order_id
      join public.order_lines l on l.order_id = o.id
      join public.mes_line_ready rd on rd.line_id = l.id
      left join public.mes_production_approvals pa on pa.production_order_id = o.id
      left join public.mes_sales_orders so on so.id = pa.sales_order_id
      left join public.mes_stock_allocations a on a.line_id = l.id
      left join (select i.line_id, sum(i.qty) sent from public.dispatch_request_items i join public.dispatch_requests r on r.id = i.request_id
                  where r.status = 'dispatched' group by i.line_id) d on d.line_id = l.id
     where auth.uid() is not null
       and not exists(select from public.mes_stock_moves m where m.line_id = l.id and m.reason = '취소 발주 잔량')
       and not exists(select from public.mes_ui_settings u where u.key = 'stock_cancel_skip:'||l.id::text)
  ) t where (x->>'qty')::numeric > 0
$$;

-- 품목관리 검색: 이카운트 품목 목록에서 품목코드·품목명·규격으로 찾기(띄어쓰기로 나눈 낱말이 모두 들어간 것, 최대 50개)
-- 기존 search_ecount_products(주문서 입력용, 코드로만 찾음)는 바꾸지 않는다. 읽기만 함.
create or replace function public.search_mes_stock_products(p_term text) returns table(prod_cd text, prod_des text, size_des text, unit text)
    language plpgsql stable
    set search_path to ''
    as $$
declare
  q text := btrim(coalesce(p_term,''));
  w text[];
  sql text := 'select p.prod_cd::text, p.prod_des::text, p.size_des::text, p.unit::text from public.ecount_products p where true';
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if length(q) not between 1 and 100 then return; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  -- 낱말마다 조건을 따로 붙여야 글자 조각 색인(idx_ecount_products_code_trgm·name·size)을 쓴다
  for i in 1..coalesce(array_length(w,1),0) loop
    sql := sql || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  sql := sql || ' order by (lower(p.prod_cd) = $2) desc, p.prod_des, p.size_des, p.prod_cd limit 50';
  return query execute sql using w, lower(q);
end;
$$;

revoke all on function public.search_mes_stock_products(text) from public, anon;
grant execute on function public.search_mes_stock_products(text) to authenticated;
revoke all on function public.mes_stock_match(text, text, text, text) from public, anon;
revoke all on function public.save_mes_stock_item(uuid, text, text, text, text, text, numeric, text, boolean) from public, anon;
grant execute on function public.mes_stock_match(text, text, text, text) to authenticated;
grant execute on function public.save_mes_stock_item(uuid, text, text, text, text, text, numeric, text, boolean) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261218150000_stock_product_toggle.sql =====================
-- 품목관리: 이카운트 품목 전체를 쭉 보여 주고, 품목마다 "재고 사용" 알약 버튼으로 켜고 끄기(2026-12-18 사용자 요청)
--   "하나하나 재고 입력하기 번거롭다 → 품목관리에 전부 나오게 하고 재고 사용 여부는 알약 버튼, 재고 사용 품목만 모아 보는 필터"
-- 재고 사용 = 그 품목코드의 재고 품목(mes_stock_items)이 있고 active. 끄면 active=false(기록은 남음), 다시 켜면 active=true.
-- 이카운트 품목 목록은 읽기만 한다.

-- 품목 목록(쪽 나눔). p_filter: all(전체) / used(재고 사용) / unused(재고 안 씀). 검색은 낱말마다 코드·품목명·규격.
create or replace function public.list_mes_stock_products(p_term text, p_filter text, p_offset integer, p_limit integer) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  q text := left(btrim(coalesce(p_term,'')), 100);
  f text := coalesce(p_filter,'all');
  lim integer := least(greatest(coalesce(p_limit,100),1),200);
  off integer := least(greatest(coalesce(p_offset,0),0),1000000);
  w text[];
  base text := ' from public.ecount_products p left join public.mes_stock_items s on s.item_code = p.prod_cd where true';
  v_total bigint;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if f not in ('all','used','unused') then raise exception '잘못된 요청입니다.'; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  for i in 1..coalesce(array_length(w,1),0) loop
    base := base || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  if f = 'used' then base := base || ' and s.active';
  elsif f = 'unused' then base := base || ' and (s.id is null or not s.active)';
  end if;
  execute 'select count(*)' || base using w into v_total;
  execute 'select coalesce(jsonb_agg(jsonb_build_object(''prod_cd'', r.prod_cd, ''prod_des'', r.prod_des, ''size_des'', r.size_des, ''unit'', r.unit,'
       || ' ''stock_id'', r.sid, ''active'', coalesce(r.active,false), ''kind'', r.kind, ''stock_unit'', r.sunit, ''safety_qty'', r.safety_qty, ''note'', r.note,'
       || ' ''on_hand'', case when r.sid is null then null else (select coalesce(sum(m.qty),0) from public.mes_stock_moves m where m.item_id = r.sid) end) order by r.prod_cd), ''[]''::jsonb)'
       || ' from (select p.prod_cd, p.prod_des, p.size_des, p.unit, s.id sid, s.active, s.kind, s.unit sunit, s.safety_qty, s.note'
       || base || ' order by p.prod_cd limit $2 offset $3) r'
    using w, lim, off into v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

-- 재고 사용 켜기/끄기. 처음 켜면 이카운트 품목명·규격으로 재고 품목을 만든다(구분 완제품, 안전재고 0).
-- 이카운트 단위가 M·EA·SET가 아니면 p_unit으로 골라 보내야 한다.
create or replace function public.set_mes_stock_product(p_code text, p_on boolean, p_unit text default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  p public.ecount_products;
  v_id uuid;
  v_unit text;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  select * into p from public.ecount_products where prod_cd = btrim(coalesce(p_code,''));
  if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', p_code; end if;
  if p.prod_cd = '00073' then raise exception '00073(기타품목)은 재고 품목으로 쓸 수 없습니다.'; end if;
  select id into v_id from public.mes_stock_items where item_code = p.prod_cd for update;
  if v_id is not null then
    update public.mes_stock_items set active = coalesce(p_on,false) where id = v_id;
    return v_id;
  end if;
  if not coalesce(p_on,false) then return null; end if;
  v_unit := upper(btrim(coalesce(nullif(btrim(coalesce(p_unit,'')),''), p.unit, '')));
  if v_unit not in ('M','EA','SET') then
    raise exception '이카운트 단위가 "%"입니다. 재고 단위(M·EA·SET)를 골라 주세요.', coalesce(p.unit,'');
  end if;
  insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
  values (p.prod_cd, p.prod_des, coalesce(p.size_des,''), v_unit, '완제품', 0, '', true, actor)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.list_mes_stock_products(text, text, integer, integer) from public, anon;
revoke all on function public.set_mes_stock_product(text, boolean, text) from public, anon;
grant execute on function public.list_mes_stock_products(text, text, integer, integer) to authenticated;
grant execute on function public.set_mes_stock_product(text, boolean, text) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261221090000_stock_product_bulk.sql =====================
-- 품목관리: 재고 사용 여러 품목 한 번에 켜기/끄기(2026-12-21 사용자 요청 "하나씩 클릭하려니 힘들다")
-- 품목 하나씩은 기존 set_mes_stock_product 그대로 쓰고, 이 함수는 그것을 품목마다 불러 결과를 모아 돌려준다.
-- p_unit: 이카운트 단위가 M·EA·SET가 아닌 품목에만 쓰는 재고 단위. 비우면 그 품목은 건너뛴다(나머지는 진행).
-- 한 품목이 안 돼도 나머지는 처리한다. 결과: {"done":처리 수, "skipped":[{"code","reason"}]}
-- 기존 표·함수는 바꾸지 않는다.

create or replace function public.set_mes_stock_products(p_codes text[], p_on boolean, p_unit text default null) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c text;
  pu text;
  u text;
  n integer := 0;
  skipped jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if p_codes is null or cardinality(p_codes) not between 1 and 2000 then raise exception '품목을 고르세요(한 번에 2000개까지).'; end if;
  if nullif(btrim(coalesce(p_unit,'')),'') is not null and upper(btrim(p_unit)) not in ('M','EA','SET') then raise exception '재고 단위는 M·EA·SET 중에서 고르세요.'; end if;
  for c in select distinct btrim(x) from unnest(p_codes) x where btrim(coalesce(x,'')) <> '' order by 1 loop
    select upper(btrim(coalesce(p.unit,''))) into pu from public.ecount_products p where p.prod_cd = c;
    if not found then skipped := skipped || jsonb_build_object('code', c, 'reason', '이카운트 품목 목록에 없음'); continue; end if;
    u := case when pu in ('M','EA','SET') then null else nullif(upper(btrim(coalesce(p_unit,''))),'') end;
    if coalesce(p_on,false) and u is null and coalesce(pu,'') not in ('M','EA','SET')
       and not exists(select from public.mes_stock_items s where s.item_code = c) then
      skipped := skipped || jsonb_build_object('code', c, 'reason', '단위를 고르지 않음(이카운트 단위 '||coalesce(nullif(pu,''),'없음')||')');
      continue;
    end if;
    begin
      perform public.set_mes_stock_product(c, coalesce(p_on,false), u);
      n := n + 1;
    exception when others then
      skipped := skipped || jsonb_build_object('code', c, 'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('done', n, 'skipped', skipped);
end;
$$;

revoke all on function public.set_mes_stock_products(text[], boolean, text) from public, anon;
grant execute on function public.set_mes_stock_products(text[], boolean, text) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261221120000_order_stock_view.sql =====================
-- 발주서 조회 팝업 "재고" 칸(2026-12-21 사용자 선택 시안 B, docs/mockup/lookup-stock.html)
-- 발주서 한 건의 품목마다 맞는 재고 품목(품목코드+단위, 코드 없거나 00073이면 품목명·규격·단위)과
-- 현재고·예약(잡아 둔 양, 이 발주서 포함)·이 줄이 잡아 둔 양·안전재고를 돌려준다. 읽기만 한다.
-- p_order_id: 작업지시된 발주서(orders.id) 또는 작업지시 전 발주서(mes_sales_orders.id)
-- 재고 사용을 끈 품목(active=false)은 안 보여 준다. 단 이 줄이 이미 재고를 잡아 두었으면 보여 준다.

create or replace function public.get_mes_order_stock(p_order_id uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_so uuid;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if exists(select from public.orders where id = p_order_id) then
    select sales_order_id into v_so from public.mes_production_approvals where production_order_id = p_order_id;
    select jsonb_agg(x order by (x->>'line_no')::int) into v_rows from (
      select jsonb_build_object('line_no', l.line_no, 'item_id', i.id, 'unit', i.unit,
        'on_hand', coalesce((select sum(m.qty) from public.mes_stock_moves m where m.item_id = i.id), 0),
        'reserved', coalesce((select sum(a.qty - a.used_qty) from public.mes_stock_allocations a where a.item_id = i.id and a.released_at is null), 0),
        'this_qty', coalesce((select a.qty from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null), 0),
        'safety_qty', i.safety_qty) x
        from public.order_lines l
        left join public.mes_sales_orders so on so.id = v_so
        join public.mes_stock_items i on i.id = coalesce(
          (select a.item_id from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null),
          public.mes_stock_match(so.lines->(l.line_no-1)->>'code', l.item_name, l.spec, l.order_unit))
       where l.order_id = p_order_id
         and (i.active or exists(select from public.mes_stock_allocations a where a.line_id = l.id and a.released_at is null))
    ) t;
  else
    select jsonb_agg(x order by (x->>'line_no')::int) into v_rows from (
      select jsonb_build_object('line_no', n, 'item_id', i.id, 'unit', i.unit,
        'on_hand', coalesce((select sum(m.qty) from public.mes_stock_moves m where m.item_id = i.id), 0),
        'reserved', coalesce((select sum(a.qty - a.used_qty) from public.mes_stock_allocations a where a.item_id = i.id and a.released_at is null), 0),
        'this_qty', 0,
        'safety_qty', i.safety_qty) x
        from public.mes_sales_orders so
        cross join lateral jsonb_array_elements(so.lines) with ordinality as e(v, n)
        join public.mes_stock_items i on i.id = public.mes_stock_match(v->>'code', v->>'name', v->>'spec', v->>'unit')
       where so.id = p_order_id and i.active
    ) t;
  end if;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.get_mes_order_stock(uuid) from public, anon;
grant execute on function public.get_mes_order_stock(uuid) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261221150000_stock_no_auto_ready.sql =====================
-- 재고로 전량 채운 품목을 작업지시 때 자동으로 "완료 체크"(mes_line_ready)하지 않는다(2026-12-21 사용자 요청)
--   "재고가 있다고 진행도가 출고가능이 되면 안 돼. 출하 쪽에서 포장도 해야 하니까 출하가 완료 체크를 했을 때만 출고가능"
--   화면은 전량 재고인 품목을 완료 체크 전까지 "재고있음"으로 보여 준다.
-- 바뀌는 것: mes_stock_allocate_on_instruct() 에서 mes_line_ready 자동 기록 3줄만 뺌(나머지는 20261218120000_stock_item_code.sql 그대로).
-- 이미 자동으로 완료 체크된 기록은 건드리지 않는다(필요하면 작업지시서에서 "취소"로 되돌림).

create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric; v_lines jsonb;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  select s.lines into v_lines from public.mes_sales_orders s where s.id = new.sales_order_id;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    v_item := public.mes_stock_match(v_lines->i->>'code', l.item_name, l.spec, l.order_unit);
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
  end loop;
  return new;
end;
$$;

-- ===================== 20261221170000_order_date_view.sql =====================
-- 발주서 조회 팝업 위쪽 "일정" 카드의 발주일자(2026-12-21 사용자 선택 시안 G, docs/mockup/lookup-header.html)
-- 작업지시된 발주서(orders)에는 발주일자 칸이 없어서, 원본 주문서(mes_sales_orders.header->>'date')에서 읽어 온다.
-- 생산관리 계정은 주문서·승인 표를 직접 못 읽으므로 읽기 전용 함수로 날짜 하나만 돌려준다. 쓰기 없음.
-- p_order_id: orders.id(작업지시된 발주서) 또는 mes_sales_orders.id(작업지시 전) 둘 다 받는다.

create or replace function public.get_mes_order_date(p_order_id uuid) returns text
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_date text;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '발주서 조회 권한이 없습니다.'; end if;
  select nullif(btrim(s.header->>'date'),'') into v_date
    from public.mes_sales_orders s
   where s.id = coalesce((select a.sales_order_id from public.mes_production_approvals a where a.production_order_id = p_order_id limit 1), p_order_id);
  return v_date;
end;
$$;

revoke all on function public.get_mes_order_date(uuid) from public, anon;
grant execute on function public.get_mes_order_date(uuid) to authenticated;

-- ===================== 20261222090000_purchase_request.sql =====================
-- 구매요청·구매 메뉴(2026-12-22 사용자 선택 시안 A: docs/mockup/purchase-request.html)
-- 흐름: 발주서 조회 팝업에서 품목을 골라 구매요청(요청됨) → 구매 메뉴에서 주문함 표시(주문함) → 물건이 오면 입고(입고됨).
--   - 입고 때 "재고관리에 구매 입고로 기록"을 켜면 맞는 재고 품목(품목코드+단위, 코드 없으면 품목명·규격·단위)에 입고 기록.
--   - "이 발주서 품목에 바로 예약"을 켜면 그 품목이 앞으로 출고될 때 이 재고에서 빠지도록 잡아 둔다(남은 출고 수량까지만).
--   - 덜 들어오면 나머지는 주문함으로 남고, 다 들어오면 입고됨.
-- 요청: 관리자·생산관리·영업(can_plan_work). 주문함·입고·주문 취소: 관리자·생산관리. 요청됨 상태 취소: 요청한 사람도.
-- 기존 표는 바꾸지 않고 표 1개·함수만 더한다. 이카운트로 보내지 않는다.

create table if not exists public.mes_purchase_requests (
    id uuid primary key default gen_random_uuid(),
    order_id uuid references public.orders(id) on delete set null,
    line_id uuid references public.order_lines(id) on delete set null,
    order_no text not null default '',
    line_no integer,
    item_code text,
    item_name text not null check (btrim(item_name) <> '' and length(item_name) <= 200),
    spec text not null default '' check (length(spec) <= 200),
    unit text not null default '' check (length(unit) <= 20),
    qty numeric not null check (qty > 0 and qty < 1000000000),
    need_date date,
    memo text not null default '' check (length(memo) <= 500),
    status text not null default 'requested' check (status in ('requested','ordered','received','cancelled')),
    received_qty numeric not null default 0 check (received_qty >= 0),
    stock_item_id uuid references public.mes_stock_items(id) on delete set null,
    requested_by uuid references auth.users(id),
    requested_at timestamp with time zone not null default now(),
    ordered_by uuid references auth.users(id),
    ordered_at timestamp with time zone,
    received_by uuid references auth.users(id),
    received_at timestamp with time zone,
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_purchase_requests_order_idx on public.mes_purchase_requests(order_id);
create index if not exists mes_purchase_requests_status_idx on public.mes_purchase_requests(status, requested_at desc);

alter table public.mes_purchase_requests enable row level security;
drop policy if exists mes_purchase_requests_read on public.mes_purchase_requests;
create policy mes_purchase_requests_read on public.mes_purchase_requests for select to authenticated using (true);
revoke all on public.mes_purchase_requests from anon, authenticated;
grant select on public.mes_purchase_requests to authenticated;

-- 주문함·입고 처리 권한(관리자·생산관리)
create or replace function public.can_manage_purchase() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and role in ('admin','production')) $$;

-- 구매요청 목록. p_order_id를 주면 그 발주서 것만(발주서 조회 팝업 꼬리표용)
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id,
      'requested_at', r.requested_at, 'requested_by', r.requested_by, 'requester', coalesce(p1.display_name, ''),
      'ordered_at', r.ordered_at, 'orderer', coalesce(p2.display_name, ''),
      'received_at', r.received_at, 'receiver', coalesce(p3.display_name, ''),
      'cancelled_at', r.cancelled_at)
      order by r.requested_at desc), '[]'::jsonb)
    from public.mes_purchase_requests r
    left join public.orders o on o.id = r.order_id
    left join public.profiles p1 on p1.user_id = r.requested_by
    left join public.profiles p2 on p2.user_id = r.ordered_by
    left join public.profiles p3 on p3.user_id = r.received_by
   where auth.uid() is not null and (p_order_id is null or r.order_id = p_order_id)
$$;

-- 구매요청 올리기. p_items = [{line_id, qty, need_date}], p_memo = 공통 메모. 올린 건수를 돌려준다.
create or replace function public.create_mes_purchase_requests(p_order_id uuid, p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders; l public.order_lines; v_lines jsonb; x jsonb; v_qty numeric; v_need date; v_code text; n integer := 0;
begin
  if actor is null or not public.can_plan_work() then raise exception '구매요청할 권한이 없습니다.'; end if;
  select * into o from public.orders where id = p_order_id;
  if not found then raise exception '발주서가 없습니다.'; end if;
  if exists(select from public.mes_order_cancellations where order_id = p_order_id) then raise exception '취소된 발주서는 구매요청할 수 없습니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '구매요청할 품목을 고르세요.'; end if;
  if length(coalesce(p_memo,'')) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  select s.lines into v_lines from public.mes_production_approvals a join public.mes_sales_orders s on s.id = a.sales_order_id where a.production_order_id = p_order_id;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into l from public.order_lines where id = nullif(x->>'line_id','')::uuid and order_id = p_order_id;
    if not found then raise exception '이 발주서의 품목이 아닙니다.'; end if;
    v_qty := nullif(x->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%번 품목: 요청 수량을 확인하세요.', l.line_no; end if;
    v_need := nullif(x->>'need_date','')::date;
    v_code := nullif(btrim(coalesce(v_lines->(l.line_no-1)->>'code','')),'');
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by)
    values (p_order_id, l.id, coalesce(o.order_no,''), l.line_no, v_code, l.item_name, coalesce(l.spec,''), coalesce(l.order_unit,''), v_qty, v_need,
            btrim(coalesce(p_memo,'')), public.mes_stock_match(v_code, l.item_name, l.spec, l.order_unit), actor);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 상태 바꾸기: order(요청됨→주문함), unorder(주문함→요청됨, 입고 전만), cancel(요청됨·입고 전 주문함 → 취소)
create or replace function public.set_mes_purchase_status(p_id uuid, p_action text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if p_action = 'order' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'requested' then raise exception '요청됨 상태만 주문함으로 바꿀 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'ordered', ordered_by = actor, ordered_at = now() where id = p_id;
  elsif p_action = 'unorder' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'ordered' or r.received_qty > 0 then raise exception '입고 전 주문함 상태만 되돌릴 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'requested', ordered_by = null, ordered_at = null where id = p_id;
  elsif p_action = 'cancel' then
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '요청한 사람이나 관리자·생산관리만 취소할 수 있습니다.'; end if;
    elsif r.status = 'ordered' and r.received_qty = 0 then
      if not public.can_manage_purchase() then raise exception '주문한 요청은 관리자·생산관리만 취소할 수 있습니다.'; end if;
    else
      raise exception '입고가 시작된 요청은 취소할 수 없습니다.';
    end if;
    update public.mes_purchase_requests set status = 'cancelled', cancelled_by = actor, cancelled_at = now() where id = p_id;
  else
    raise exception '잘못된 요청입니다.';
  end if;
end;
$$;

-- 입고 처리. p_to_stock: 재고관리에 "구매 입고"로 기록, p_reserve: 이 발주서 품목의 남은 출고분만큼 예약(재고 기록할 때만)
-- 돌려주는 값: {status, received_qty, stock_in, reserved}
create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  if coalesce(p_to_stock, false) then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, p_qty, 'in', '구매 입고', concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer), '구매요청 입고', actor);
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(p_qty, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(p_qty, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;
  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         received_by = actor, received_at = now()
   where id = p_id;
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_item is not null, 'reserved', v_add);
end;
$$;

revoke all on function public.can_manage_purchase() from public, anon;
revoke all on function public.list_mes_purchase_requests(uuid) from public, anon;
revoke all on function public.create_mes_purchase_requests(uuid, jsonb, text) from public, anon;
revoke all on function public.set_mes_purchase_status(uuid, text) from public, anon;
revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean) from public, anon;
grant execute on function public.can_manage_purchase() to authenticated;
grant execute on function public.list_mes_purchase_requests(uuid) to authenticated;
grant execute on function public.create_mes_purchase_requests(uuid, jsonb, text) to authenticated;
grant execute on function public.set_mes_purchase_status(uuid, text) to authenticated;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261222100000_stock_product_category.sql =====================
-- 품목관리: 대분류(트레이·덕트·기타) · 세부(C/T, C/D …) · 재질(GI, GI+분체, HR, HR+분체, H.D.G, P/M, 기타)로 고르기
-- (2026-12-22 사용자 요청: "트레이랑 덕트 같은 카테고리 나눠서 대분류로 선택", "재질도 선택 — GI, HR, HDG, GI+분체")
-- 이카운트 품목의 분류 칸(class_cd 등)은 비어 있어서 품목명으로 나눈다. 이카운트 품목 표(ecount_products)는 바꾸지 않는다(읽기만).
--   세부 = 품목명 앞글자: C/T, M/T, CABLE TRAY → 트레이 / C/D, P/D, CABLE DUCT, PERFORATED → 덕트 / 나머지 → 기타
--   재질 = 품목명 끝 괄호: (GI+분체)·(GI+분)·(G.I+분체) → GI+분체, (HR+분체)·(HR+분) → HR+분체, (H.D.G) → H.D.G,
--          (GI)·(G.I) → GI, (HR) → HR, (P/M) → P/M, 나머지 → 기타
-- list_mes_stock_products에 p_cat·p_part·p_mat·p_counts를 더한다(기존 4개 값만 보내는 호출도 그대로 동작).
-- 돌려주는 값에 groups(세부·재질별 품목 수, 검색어·재고 사용 필터 반영)를 더해 화면의 탭·칩 숫자로 쓴다.

drop function if exists public.list_mes_stock_products(text, text, integer, integer);

create or replace function public.list_mes_stock_products(p_term text, p_filter text, p_offset integer, p_limit integer,
    p_cat text default 'all', p_part text default '', p_mat text default '', p_counts boolean default true) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  q text := left(btrim(coalesce(p_term,'')), 100);
  f text := coalesce(p_filter,'all');
  c text := coalesce(nullif(p_cat,''),'all');
  pt text := coalesce(p_part,'');
  m text := coalesce(p_mat,'');
  lim integer := least(greatest(coalesce(p_limit,100),1),200);
  off integer := least(greatest(coalesce(p_offset,0),0),1000000);
  w text[];
  -- 세부·재질 식(품목명으로 계산). 함수로 빼지 않고 글자로 넣어 줄마다 빠르게 계산되게 한다.
  part_x constant text := $x$(case
      when upper(ltrim(p.prod_des)) like 'C/T%' then 'C/T' when upper(ltrim(p.prod_des)) like 'M/T%' then 'M/T'
      when upper(ltrim(p.prod_des)) like 'CABLE TRAY%' then 'CABLE TRAY'
      when upper(ltrim(p.prod_des)) like 'C/D%' then 'C/D' when upper(ltrim(p.prod_des)) like 'P/D%' then 'P/D'
      when upper(ltrim(p.prod_des)) like 'CABLE DUCT%' then 'CABLE DUCT' when upper(ltrim(p.prod_des)) like 'PERFORATED%' then 'PERFORATED'
    end)$x$;
  mat_x constant text := $x$(case
      when upper(p.prod_des) ~ 'G\.?I\s*\+\s*분(체)?\s*\)?\s*$' then 'GI+분체'
      when upper(p.prod_des) ~ 'HR\s*\+\s*분(체)?\s*\)?\s*$' then 'HR+분체'
      when upper(p.prod_des) ~ 'H\.?D\.?G\.?\s*\)?\s*$' then 'H.D.G'
      when upper(p.prod_des) ~ 'G\.?I\s*\)\s*$' then 'GI'
      when upper(p.prod_des) ~ 'HR\s*\)\s*$' then 'HR'
      when upper(p.prod_des) ~ 'P/M\s*\)\s*$' then 'P/M'
      else '기타'
    end)$x$;
  base text := ' from public.ecount_products p left join public.mes_stock_items s on s.item_code = p.prod_cd where true';
  sel text := '';
  v_groups jsonb := null;
  v_total bigint;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if f not in ('all','used','unused') or c not in ('all','tray','duct','etc')
     or pt not in ('','C/T','M/T','CABLE TRAY','C/D','P/D','CABLE DUCT','PERFORATED')
     or m not in ('','GI','GI+분체','HR','HR+분체','H.D.G','P/M','기타') then raise exception '잘못된 요청입니다.'; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  for i in 1..coalesce(array_length(w,1),0) loop
    base := base || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  if f = 'used' then base := base || ' and s.active';
  elsif f = 'unused' then base := base || ' and (s.id is null or not s.active)';
  end if;
  -- 대분류·세부·재질 조건(목록과 합계에만. groups는 이 조건 없이 세서 탭·칩 숫자로 씀)
  if pt <> '' then sel := sel || format(' and %s = %L', part_x, pt);
  elsif c = 'tray' then sel := sel || format(' and %s in (''C/T'',''M/T'',''CABLE TRAY'')', part_x);
  elsif c = 'duct' then sel := sel || format(' and %s in (''C/D'',''P/D'',''CABLE DUCT'',''PERFORATED'')', part_x);
  elsif c = 'etc' then sel := sel || format(' and %s is null', part_x);
  end if;
  if m <> '' then sel := sel || format(' and %s = %L', mat_x, m); end if;

  if p_counts then
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''p'', g.pt, ''m'', g.mt, ''n'', g.n)), ''[]''::jsonb)'
         || ' from (select %s pt, %s mt, count(*) n', part_x, mat_x) || base || ' group by 1, 2) g'
      using w into v_groups;
    select coalesce(sum((e->>'n')::bigint),0) into v_total from jsonb_array_elements(v_groups) e
     where (case when pt <> '' then e->>'p' = pt
                 when c = 'tray' then e->>'p' in ('C/T','M/T','CABLE TRAY')
                 when c = 'duct' then e->>'p' in ('C/D','P/D','CABLE DUCT','PERFORATED')
                 when c = 'etc' then e->>'p' is null
                 else true end)
       and (m = '' or e->>'m' = m);
  else
    execute 'select count(*)' || base || sel using w into v_total;
  end if;
  execute 'select coalesce(jsonb_agg(jsonb_build_object(''prod_cd'', r.prod_cd, ''prod_des'', r.prod_des, ''size_des'', r.size_des, ''unit'', r.unit,'
       || ' ''stock_id'', r.sid, ''active'', coalesce(r.active,false), ''kind'', r.kind, ''stock_unit'', r.sunit, ''safety_qty'', r.safety_qty, ''note'', r.note,'
       || ' ''part'', r.pt, ''mat'', r.mt,'
       || ' ''on_hand'', case when r.sid is null then null else (select coalesce(sum(m.qty),0) from public.mes_stock_moves m where m.item_id = r.sid) end) order by r.prod_cd), ''[]''::jsonb)'
       || format(' from (select p.prod_cd, p.prod_des, p.size_des, p.unit, s.id sid, s.active, s.kind, s.unit sunit, s.safety_qty, s.note, %s pt, %s mt', part_x, mat_x)
       || base || sel || ' order by p.prod_cd limit $2 offset $3) r'
    using w, lim, off into v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows, 'groups', v_groups);
end;
$$;

revoke all on function public.list_mes_stock_products(text, text, integer, integer, text, text, text, boolean) from public, anon;
grant execute on function public.list_mes_stock_products(text, text, integer, integer, text, text, text, boolean) to authenticated;

-- ===================== 20261222120000_purchase_order.sql =====================
-- 구매발주서(구매처에 보내기, 2026-12-22 사용자 선택 시안 A: docs/mockup/purchase-order.html)
-- 사용자: "구매부서에서 요청을 누르면 거래처에 구매요청을 할 수 있게, 매번 새로 입력하는 게 번거로워서. 팩스나 이메일로 전송이 목적"
-- 흐름: 구매 메뉴에서 요청됨 요청 여러 건 체크 → 구매발주서 작성(구매처·납품일·장소·단가·전달 사항, 대부분 자동) → 보내기
--       (지금은 인쇄·PDF 후 복합기 팩스 / PC 메일 프로그램 열기. MES는 보낸 방법·시각만 기록) → 고른 요청은 "주문함".
-- 구매처 연락처(팩스·이메일)는 이카운트 거래처에 없어서 MES에 따로 저장한다(이카운트로 보내지 않음).
-- 회사 정보(문서 아래 상호·전화·팩스·담당)는 mes_ui_settings 'purchase_company'에 저장.
-- 앞 migration(20261222090000_purchase_request.sql)의 표에 칸 3개를 더하고, 목록·상태 함수 2개를 바꾼다. 다른 기존 표는 바꾸지 않는다.

create table if not exists public.mes_purchase_vendors (
    id uuid primary key default gen_random_uuid(),
    cust_cd text check (cust_cd is null or length(cust_cd) <= 30),
    name text not null check (btrim(name) <> '' and length(name) <= 100),
    contact text not null default '' check (length(contact) <= 50),
    phone text not null default '' check (length(phone) <= 40),
    fax text not null default '' check (length(fax) <= 40),
    email text not null default '' check (length(email) <= 120),
    memo text not null default '' check (length(memo) <= 300),
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now(),
    updated_at timestamp with time zone not null default now()
);
create unique index if not exists mes_purchase_vendors_name_key on public.mes_purchase_vendors (lower(btrim(name)));

create table if not exists public.mes_purchase_orders (
    id uuid primary key default gen_random_uuid(),
    po_no text not null unique,
    vendor_id uuid references public.mes_purchase_vendors(id) on delete set null,
    vendor_name text not null,
    vendor_contact text not null default '',
    vendor_fax text not null default '',
    vendor_email text not null default '',
    deliver_date date,
    deliver_place text not null default '' check (length(deliver_place) <= 300),
    note text not null default '' check (length(note) <= 1000),
    send_method text not null check (send_method in ('fax','email','print')),
    send_count integer not null default 1,
    sent_at timestamp with time zone not null default now(),
    sent_by uuid references auth.users(id),
    created_by uuid references auth.users(id),
    created_at timestamp with time zone not null default now()
);
create index if not exists mes_purchase_orders_at_idx on public.mes_purchase_orders(created_at desc);

alter table public.mes_purchase_requests add column if not exists po_id uuid references public.mes_purchase_orders(id) on delete set null;
alter table public.mes_purchase_requests add column if not exists vendor_id uuid references public.mes_purchase_vendors(id) on delete set null;
alter table public.mes_purchase_requests add column if not exists unit_price numeric check (unit_price is null or (unit_price >= 0 and unit_price < 10000000000));
create index if not exists mes_purchase_requests_po_idx on public.mes_purchase_requests(po_id);

alter table public.mes_purchase_vendors enable row level security;
alter table public.mes_purchase_orders enable row level security;
drop policy if exists mes_purchase_vendors_read on public.mes_purchase_vendors;
create policy mes_purchase_vendors_read on public.mes_purchase_vendors for select to authenticated using (true);
drop policy if exists mes_purchase_orders_read on public.mes_purchase_orders;
create policy mes_purchase_orders_read on public.mes_purchase_orders for select to authenticated using (true);
revoke all on public.mes_purchase_vendors, public.mes_purchase_orders from anon, authenticated;
grant select on public.mes_purchase_vendors, public.mes_purchase_orders to authenticated;

-- 구매요청 목록: 발주서 번호·구매처·단가·현장주소·이 품목을 마지막으로 산 구매처(작성 창 자동 채움용) 추가
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''), 'site_address', coalesce(o.site_address, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id, 'unit_price', r.unit_price,
      'po_id', r.po_id, 'po_no', po.po_no, 'vendor_id', r.vendor_id, 'vendor_name', coalesce(po.vendor_name, v.name),
      'last_vendor_id', lv.vendor_id,
      'requested_at', r.requested_at, 'requested_by', r.requested_by, 'requester', coalesce(p1.display_name, ''),
      'ordered_at', r.ordered_at, 'orderer', coalesce(p2.display_name, ''),
      'received_at', r.received_at, 'receiver', coalesce(p3.display_name, ''),
      'cancelled_at', r.cancelled_at)
      order by r.requested_at desc), '[]'::jsonb)
    from public.mes_purchase_requests r
    left join public.orders o on o.id = r.order_id
    left join public.mes_purchase_orders po on po.id = r.po_id
    left join public.mes_purchase_vendors v on v.id = r.vendor_id
    left join lateral (
      select x.vendor_id from public.mes_purchase_requests x
       where x.vendor_id is not null and x.id <> r.id
         and (case when coalesce(nullif(btrim(r.item_code),''),'00073') <> '00073' then upper(x.item_code) = upper(r.item_code)
                   else lower(btrim(x.item_name)) = lower(btrim(r.item_name)) and lower(btrim(x.spec)) = lower(btrim(r.spec)) end)
       order by x.ordered_at desc nulls last limit 1) lv on true
    left join public.profiles p1 on p1.user_id = r.requested_by
    left join public.profiles p2 on p2.user_id = r.ordered_by
    left join public.profiles p3 on p3.user_id = r.received_by
   where auth.uid() is not null and (p_order_id is null or r.order_id = p_order_id)
$$;

-- 상태 바꾸기: unorder(주문함→요청됨)일 때 구매발주서 연결도 푼다. 나머지는 앞 migration과 같음.
create or replace function public.set_mes_purchase_status(p_id uuid, p_action text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if p_action = 'order' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'requested' then raise exception '요청됨 상태만 주문함으로 바꿀 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'ordered', ordered_by = actor, ordered_at = now() where id = p_id;
  elsif p_action = 'unorder' then
    if not public.can_manage_purchase() then raise exception '주문 처리 권한이 없습니다(관리자·생산관리).'; end if;
    if r.status <> 'ordered' or r.received_qty > 0 then raise exception '입고 전 주문함 상태만 되돌릴 수 있습니다.'; end if;
    update public.mes_purchase_requests set status = 'requested', ordered_by = null, ordered_at = null, po_id = null where id = p_id;
  elsif p_action = 'cancel' then
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '요청한 사람이나 관리자·생산관리만 취소할 수 있습니다.'; end if;
    elsif r.status = 'ordered' and r.received_qty = 0 then
      if not public.can_manage_purchase() then raise exception '주문한 요청은 관리자·생산관리만 취소할 수 있습니다.'; end if;
    else
      raise exception '입고가 시작된 요청은 취소할 수 없습니다.';
    end if;
    update public.mes_purchase_requests set status = 'cancelled', cancelled_by = actor, cancelled_at = now(), po_id = null where id = p_id;
  else
    raise exception '잘못된 요청입니다.';
  end if;
end;
$$;

-- 구매처 목록(최근에 쓴 순)
create or replace function public.list_mes_purchase_vendors() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'cust_cd', v.cust_cd, 'name', v.name, 'contact', v.contact, 'phone', v.phone,
      'fax', v.fax, 'email', v.email, 'memo', v.memo, 'last_at', l.last_at) order by l.last_at desc nulls last, v.name), '[]'::jsonb)
    from public.mes_purchase_vendors v
    left join (select vendor_id, max(sent_at) last_at from public.mes_purchase_orders group by vendor_id) l on l.vendor_id = v.id
   where auth.uid() is not null
$$;

-- 구매처 저장(새로 만들기·고치기). p = {id?, cust_cd, name, contact, phone, fax, email, memo}
create or replace function public.save_mes_purchase_vendor(p jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v_id uuid; v_name text := btrim(coalesce(p->>'name',''));
begin
  if actor is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  if v_name = '' then raise exception '구매처 이름을 입력하세요.'; end if;
  if nullif(p->>'id','') is null then
    insert into public.mes_purchase_vendors(cust_cd, name, contact, phone, fax, email, memo, created_by)
    values (nullif(btrim(coalesce(p->>'cust_cd','')),''), v_name, btrim(coalesce(p->>'contact','')), btrim(coalesce(p->>'phone','')),
            btrim(coalesce(p->>'fax','')), btrim(coalesce(p->>'email','')), btrim(coalesce(p->>'memo','')), actor)
    returning id into v_id;
  else
    update public.mes_purchase_vendors set cust_cd = nullif(btrim(coalesce(p->>'cust_cd','')),''), name = v_name,
      contact = btrim(coalesce(p->>'contact','')), phone = btrim(coalesce(p->>'phone','')), fax = btrim(coalesce(p->>'fax','')),
      email = btrim(coalesce(p->>'email','')), memo = btrim(coalesce(p->>'memo','')), updated_at = now()
     where id = (p->>'id')::uuid returning id into v_id;
    if v_id is null then raise exception '구매처가 없습니다.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 이름의 구매처가 이미 있습니다.';
end;
$$;

-- 구매발주서 만들기(= 보냄으로 기록). p_lines = [{id, qty, unit_price}] (요청됨 상태 구매요청만).
-- 고른 요청은 주문함 + 이 발주서·구매처·수량·단가로 바뀐다. 돌려주는 값: {id, po_no}
create or replace function public.create_mes_purchase_order(p_vendor_id uuid, p_lines jsonb, p_deliver_date date, p_deliver_place text, p_note text, p_method text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v public.mes_purchase_vendors; x jsonb; r public.mes_purchase_requests;
  v_id uuid; v_no text; v_day text := to_char(now() at time zone 'Asia/Seoul', 'YYMMDD'); v_seq integer; v_qty numeric; v_price numeric;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '구매발주서를 만들 권한이 없습니다(관리자·생산관리).'; end if;
  if p_method not in ('fax','email','print') then raise exception '보내는 방법을 고르세요.'; end if;
  select * into v from public.mes_purchase_vendors where id = p_vendor_id;
  if not found then raise exception '구매처를 고르세요.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception '품목을 고르세요.'; end if;
  perform pg_advisory_xact_lock(hashtext('mes_purchase_po_no'));
  select coalesce(max(nullif(split_part(po_no, '-', 3), '')::integer), 0) + 1 into v_seq from public.mes_purchase_orders where po_no like 'PO-' || v_day || '-%';
  v_no := 'PO-' || v_day || '-' || lpad(v_seq::text, 3, '0');
  insert into public.mes_purchase_orders(po_no, vendor_id, vendor_name, vendor_contact, vendor_fax, vendor_email, deliver_date, deliver_place, note, send_method, sent_by, created_by)
  values (v_no, v.id, v.name, v.contact, v.fax, v.email, p_deliver_date, btrim(coalesce(p_deliver_place,'')), btrim(coalesce(p_note,'')), p_method, actor, actor)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into r from public.mes_purchase_requests where id = nullif(x->>'id','')::uuid for update;
    if not found then raise exception '구매요청이 없습니다.'; end if;
    if r.status <> 'requested' then raise exception '%: 요청됨 상태만 구매발주서에 넣을 수 있습니다(이미 주문했거나 취소됨).', r.item_name; end if;
    v_qty := coalesce(nullif(x->>'qty','')::numeric, r.qty);
    if v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 수량을 확인하세요.', r.item_name; end if;
    v_price := nullif(x->>'unit_price','')::numeric;
    if v_price is not null and (v_price < 0 or v_price >= 10000000000) then raise exception '%: 단가를 확인하세요.', r.item_name; end if;
    update public.mes_purchase_requests set status = 'ordered', ordered_by = actor, ordered_at = now(), po_id = v_id, vendor_id = v.id, qty = v_qty, unit_price = v_price
     where id = r.id;
  end loop;
  return jsonb_build_object('id', v_id, 'po_no', v_no);
end;
$$;

-- 다시 보내기(보낸 방법·시각만 새로 기록)
create or replace function public.resend_mes_purchase_order(p_id uuid, p_method text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if p_method not in ('fax','email','print') then raise exception '보내는 방법을 고르세요.'; end if;
  update public.mes_purchase_orders set send_method = p_method, send_count = send_count + 1, sent_at = now(), sent_by = auth.uid() where id = p_id;
  if not found then raise exception '구매발주서가 없습니다.'; end if;
end;
$$;

-- 구매발주서 목록(품목은 연결된 구매요청에서)
create or replace function public.list_mes_purchase_orders() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'po_no', o.po_no, 'vendor_id', o.vendor_id, 'vendor_name', o.vendor_name,
      'vendor_contact', o.vendor_contact, 'vendor_fax', o.vendor_fax, 'vendor_email', o.vendor_email,
      'deliver_date', o.deliver_date, 'deliver_place', o.deliver_place, 'note', o.note, 'send_method', o.send_method, 'send_count', o.send_count,
      'sent_at', o.sent_at, 'sender', coalesce(p.display_name, ''), 'created_at', o.created_at,
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'order_no', r.order_no, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
          'qty', r.qty, 'unit_price', r.unit_price, 'received_qty', r.received_qty, 'status', r.status) order by r.order_no, r.line_no)
        from public.mes_purchase_requests r where r.po_id = o.id), '[]'::jsonb))
      order by o.created_at desc), '[]'::jsonb)
    from public.mes_purchase_orders o
    left join public.profiles p on p.user_id = o.sent_by
   where auth.uid() is not null
$$;

-- 회사 정보(구매발주서 문서 아래): {name, address, phone, fax, email, person}
create or replace function public.save_mes_purchase_company(p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if jsonb_typeof(p) is distinct from 'object' or length(p::text) > 2000 then raise exception '잘못된 요청입니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at) values ('purchase_company', p, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.list_mes_purchase_vendors() from public, anon;
revoke all on function public.save_mes_purchase_vendor(jsonb) from public, anon;
revoke all on function public.create_mes_purchase_order(uuid, jsonb, date, text, text, text) from public, anon;
revoke all on function public.resend_mes_purchase_order(uuid, text) from public, anon;
revoke all on function public.list_mes_purchase_orders() from public, anon;
revoke all on function public.save_mes_purchase_company(jsonb) from public, anon;
grant execute on function public.list_mes_purchase_vendors() to authenticated;
grant execute on function public.save_mes_purchase_vendor(jsonb) to authenticated;
grant execute on function public.create_mes_purchase_order(uuid, jsonb, date, text, text, text) to authenticated;
grant execute on function public.resend_mes_purchase_order(uuid, text) to authenticated;
grant execute on function public.list_mes_purchase_orders() to authenticated;
grant execute on function public.save_mes_purchase_company(jsonb) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261222150000_purchase_unreceive.sql =====================
-- 구매 입고 되돌리기(2026-12-22 사용자: "입고됨을 되돌리는 기능도 해줘")
-- 입고됨(또는 일부 입고된 주문함) 요청의 입고를 모두 취소하고 "주문함"으로 되돌린다.
-- 재고에 더했던 양은 재고관리에 "구매 입고 취소"(-수량)로 빼고, 발주서 몫으로 찜했던 양도 푼다.
-- 이를 위해 입고 때 재고에 더한 양(stocked_qty)·찜한 양(reserved_qty)을 요청에 따로 남긴다(receive 함수 다시 정의).
-- 기존 표에는 칸 2개만 더한다. 다른 기존 표는 바꾸지 않는다.

alter table public.mes_purchase_requests add column if not exists stocked_qty numeric not null default 0 check (stocked_qty >= 0);
alter table public.mes_purchase_requests add column if not exists reserved_qty numeric not null default 0 check (reserved_qty >= 0);

-- 이미 입고된 요청: 재고관리 "구매 입고" 기록에서 재고에 더한 양을 찾아 채운다(찜한 양은 알 수 없어 0 → 되돌릴 때 찜은 그대로 둠)
update public.mes_purchase_requests r
   set stocked_qty = least(r.received_qty, coalesce((
         select sum(m.qty) from public.mes_stock_moves m
          where m.item_id = r.stock_item_id and m.reason = '구매 입고' and m.memo = '구매요청 입고'
            and m.ref like r.order_no || '%' and m.created_at >= r.requested_at), 0))
 where r.received_qty > 0 and r.stock_item_id is not null and r.stocked_qty = 0;

-- 입고(앞 migration과 같고, 재고에 더한 양·찜한 양을 남기는 것만 다름)
create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  if coalesce(p_to_stock, false) then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, p_qty, 'in', '구매 입고', concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer), '구매요청 입고', actor);
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(p_qty, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(p_qty, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;
  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         stocked_qty = stocked_qty + case when v_item is not null then p_qty else 0 end, reserved_qty = reserved_qty + v_add,
         received_by = actor, received_at = now()
   where id = p_id;
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_item is not null, 'reserved', v_add);
end;
$$;

-- 입고 되돌리기: 입고 전체를 취소하고 주문함으로. 돌려주는 값: {unstocked, unreserved}
create or replace function public.unreceive_mes_purchase_request(p_id uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.mes_purchase_requests; o public.orders; v_alloc public.mes_stock_allocations;
  v_on_hand numeric; v_unres numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 되돌리기 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.received_qty <= 0 or r.status not in ('received','ordered') then raise exception '입고된 요청만 되돌릴 수 있습니다.'; end if;
  if r.stocked_qty > 0 and r.stock_item_id is not null then
    perform 1 from public.mes_stock_items where id = r.stock_item_id for update;
    v_on_hand := public.mes_stock_on_hand(r.stock_item_id);
    if v_on_hand < r.stocked_qty then
      raise exception '이 입고로 들어온 % 중 일부가 이미 재고에서 나갔습니다(지금 재고 %). 재고관리에서 먼저 확인하세요.', r.stocked_qty, v_on_hand;
    end if;
    -- 이 발주서 몫으로 찜한 양 풀기(이미 쓴 만큼은 못 품)
    if r.reserved_qty > 0 and r.line_id is not null then
      select * into v_alloc from public.mes_stock_allocations where line_id = r.line_id and item_id = r.stock_item_id for update;
      if found and v_alloc.released_at is null then
        v_unres := least(r.reserved_qty, v_alloc.qty - v_alloc.used_qty);
        if v_unres > 0 then
          if v_alloc.qty - v_unres <= 0 then delete from public.mes_stock_allocations where line_id = r.line_id;
          else update public.mes_stock_allocations set qty = qty - v_unres where line_id = r.line_id; end if;
        end if;
      end if;
    end if;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (r.stock_item_id, -r.stocked_qty, 'out', '구매 입고 취소', concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer), '구매요청 입고 되돌림', actor);
  end if;
  update public.mes_purchase_requests
     set status = 'ordered', received_qty = 0, stocked_qty = 0, reserved_qty = 0, received_by = null, received_at = null
   where id = p_id;
  return jsonb_build_object('unstocked', r.stocked_qty, 'unreserved', v_unres);
end;
$$;

revoke all on function public.unreceive_mes_purchase_request(uuid) from public, anon;
grant execute on function public.unreceive_mes_purchase_request(uuid) to authenticated;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261223090000_purchase_edit.sql =====================
-- 구매요청 수정·삭제(2026-12-23 사용자 선택 시안 A: docs/mockup/purchase-edit.html)
-- 구매 메뉴에서 줄을 체크해 [수정](한 창에서 여러 줄) / [삭제].
--   요청됨: 품목명·규격·단위·수량·필요일·메모 모두 수정, 삭제 가능(관리자·생산관리 또는 요청한 사람)
--   주문함: 구매처에 이미 보낸 것이라 필요일·메모만 수정(관리자·생산관리). 입고 전이면 삭제 가능(구매발주서 목록에서도 빠짐)
--   입고됨: 메모만 수정(관리자·생산관리). 입고가 있으면 삭제 불가 → [입고 되돌리기] 먼저(재고 수량이 꼬이지 않게)
--   취소: 삭제 가능(관리자·생산관리 또는 요청한 사람)
-- 기존 표·함수는 바꾸지 않고 함수 2개만 더한다.

-- p_items = [{id, item_name, spec, unit, qty, need_date, memo}] — 상태가 허락하지 않는 칸은 무시하지 않고 거절한다(값이 그대로면 통과).
create or replace function public.update_mes_purchase_requests(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x jsonb;
  r public.mes_purchase_requests;
  v_name text; v_spec text; v_unit text; v_qty numeric; v_need date; v_memo text;
  n integer := 0;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '고칠 구매요청이 없습니다.'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception '한 번에 너무 많습니다.'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into r from public.mes_purchase_requests where id = nullif(x->>'id','')::uuid for update;
    if not found then raise exception '구매요청이 없습니다(이미 지워졌을 수 있습니다).'; end if;
    v_name := btrim(coalesce(x->>'item_name', r.item_name));
    v_spec := btrim(coalesce(x->>'spec', r.spec));
    v_unit := btrim(coalesce(x->>'unit', r.unit));
    v_qty := coalesce(nullif(x->>'qty','')::numeric, r.qty);
    v_need := case when x ? 'need_date' then nullif(x->>'need_date','')::date else r.need_date end;
    v_memo := btrim(coalesce(x->>'memo', r.memo));
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name = '' then raise exception '품목명을 넣으세요.'; end if;
      if not (v_qty > 0) then raise exception '%: 수량은 0보다 커야 합니다.', v_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty then
        raise exception '%: 주문함 상태는 구매처에 이미 보내서 필요일·메모만 고칠 수 있습니다.', r.item_name; end if;
    elsif r.status = 'received' then
      if not public.can_manage_purchase() then raise exception '%: 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty or v_need is distinct from r.need_date then
        raise exception '%: 입고됨 상태는 메모만 고칠 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 취소된 요청은 고칠 수 없습니다.', r.item_name;
    end if;
    update public.mes_purchase_requests set item_name = v_name, spec = v_spec, unit = v_unit, qty = v_qty, need_date = v_need, memo = v_memo
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 지운 개수를 돌려준다. 하나라도 지울 수 없으면 아무것도 지우지 않는다(화면에서 미리 걸러 보냄).
create or replace function public.delete_mes_purchase_requests(p_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests;
  n integer := 0;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  if cardinality(p_ids) > 500 then raise exception '한 번에 너무 많습니다.'; end if;
  for r in select * from public.mes_purchase_requests where id = any(p_ids) order by id for update loop
    if r.received_qty > 0 then raise exception '%: 입고된 요청은 [입고 되돌리기] 후에 지울 수 있습니다.', r.item_name; end if;
    if r.status in ('requested','cancelled') then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 지울 수 있습니다.', r.item_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 지울 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 지울 수 없는 상태입니다.', r.item_name;
    end if;
  end loop;
  delete from public.mes_purchase_requests where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.update_mes_purchase_requests(jsonb) from public, anon;
revoke all on function public.delete_mes_purchase_requests(uuid[]) from public, anon;
grant execute on function public.update_mes_purchase_requests(jsonb) to authenticated;
grant execute on function public.delete_mes_purchase_requests(uuid[]) to authenticated;

-- ===================== 20261223120000_purchase_over_receive.sql =====================
-- 구매 입고: 주문보다 많이 들어왔을 때 남는 수량을 재고로(2026-12-23 사용자 선택 시안 A: docs/mockup/purchase-overreceive.html)
-- 예: 100 주문 → 120 입고. 주문분 100은 지금처럼(재고에 더하기·발주서 몫 찜), 남는 20은 따로 "재고로 넣기".
--   - 남는 것을 재고로 넣을 때 맞는 재고 품목이 없으면 그 자리에서 재고 품목으로 만든다(품목관리 "재고 사용" 켜짐, 구분 구매품).
--     꺼져 있던 재고 품목이면 다시 켠다. 단위가 M·EA·SET이 아니면 만들 수 없다는 안내.
--   - 남는 것을 넣은 양은 extra_qty에 따로 남긴다(구매 목록 "+20 재고" 표시). 재고에 넣은 전체 양(stocked_qty)에도 더해서
--     [입고 되돌리기]를 누르면 남는 것까지 같이 빠진다.
-- receive_mes_purchase_request: 인자 4개 → 5개(p_extra_to_stock, 기본 false). 같은 이름 함수가 두 개 생기지 않게 예전 것을 지우고 다시 만든다.
-- unreceive_mes_purchase_request: 되돌릴 때 extra_qty도 0으로(그 밖에는 20261222150000_purchase_unreceive.sql과 같음).

alter table public.mes_purchase_requests add column if not exists extra_qty numeric not null default 0 check (extra_qty >= 0);

drop function if exists public.receive_mes_purchase_request(uuid, numeric, boolean, boolean);

create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean, p_extra_to_stock boolean default false) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
  v_over numeric; v_main numeric; v_extra numeric := 0; v_xitem uuid; v_unit text; v_ref text; v_stocked numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  -- 이번 입고 중 주문보다 더 온 양(앞서 이미 넘친 것은 빼고)
  v_over := greatest(0, v_total - r.qty) - greatest(0, r.received_qty - r.qty);
  v_main := p_qty - v_over;
  select * into o from public.orders where id = r.order_id;
  v_ref := concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer);

  -- 주문분: 지금처럼 재고에 더하고 발주서 몫으로 찜
  if coalesce(p_to_stock, false) and v_main > 0 then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, v_main, 'in', '구매 입고', v_ref, '구매요청 입고', actor);
    v_stocked := v_main;
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(v_main, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(v_main, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;

  -- 남는 것: 재고로(재고 품목이 없으면 만든다). 찜하지 않는다(누구나 쓸 수 있는 재고)
  if coalesce(p_extra_to_stock, false) and v_over > 0 then
    v_xitem := coalesce(v_item, r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_xitem is null then
      v_unit := upper(btrim(coalesce(r.unit, '')));
      if v_unit not in ('M','EA','SET') then
        raise exception '단위가 "%"이라 재고 품목으로 만들 수 없습니다(M·EA·SET만). 남는 수량 재고 넣기를 끄고 입고하세요.', coalesce(r.unit, '');
      end if;
      if nullif(btrim(coalesce(r.item_code, '')), '') is not null and btrim(r.item_code) <> '00073'
         and exists(select from public.mes_stock_items s where upper(s.item_code) = upper(btrim(r.item_code))) then
        raise exception '품목코드 %가 다른 단위로 재고 품목에 있습니다. 품목관리에서 확인하세요.', r.item_code;
      end if;
      insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
      values (case when btrim(coalesce(r.item_code, '')) in ('', '00073') then null else btrim(r.item_code) end,
              r.item_name, coalesce(r.spec, ''), v_unit, '구매품', 0, '구매 입고 남는 수량으로 등록', true, actor)
      returning id into v_xitem;
    else
      update public.mes_stock_items set active = true where id = v_xitem and not active;
    end if;
    -- 한 요청의 재고 품목은 하나(되돌리기가 한 품목에서 뺀다)
    if v_item is not null and v_xitem <> v_item then raise exception '주문분과 남는 수량의 재고 품목이 다릅니다.'; end if;
    if r.stock_item_id is not null and r.stocked_qty > 0 and v_xitem <> r.stock_item_id then
      raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
    end if;
    perform 1 from public.mes_stock_items where id = v_xitem for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_xitem, v_over, 'in', '구매 입고', v_ref, '주문보다 더 들어온 수량', actor);
    v_extra := v_over;
    v_stocked := v_stocked + v_over;
    v_item := v_xitem;
  end if;

  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         stocked_qty = stocked_qty + v_stocked, reserved_qty = reserved_qty + v_add, extra_qty = extra_qty + v_extra,
         received_by = actor, received_at = now()
   where id = p_id;
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_stocked > 0, 'reserved', v_add, 'extra', v_extra, 'over', v_over);
end;
$$;

create or replace function public.unreceive_mes_purchase_request(p_id uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.mes_purchase_requests; o public.orders; v_alloc public.mes_stock_allocations;
  v_on_hand numeric; v_unres numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 되돌리기 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.received_qty <= 0 or r.status not in ('received','ordered') then raise exception '입고된 요청만 되돌릴 수 있습니다.'; end if;
  if r.stocked_qty > 0 and r.stock_item_id is not null then
    perform 1 from public.mes_stock_items where id = r.stock_item_id for update;
    v_on_hand := public.mes_stock_on_hand(r.stock_item_id);
    if v_on_hand < r.stocked_qty then
      raise exception '이 입고로 들어온 % 중 일부가 이미 재고에서 나갔습니다(지금 재고 %). 재고관리에서 먼저 확인하세요.', r.stocked_qty, v_on_hand;
    end if;
    -- 이 발주서 몫으로 찜한 양 풀기(이미 쓴 만큼은 못 품)
    if r.reserved_qty > 0 and r.line_id is not null then
      select * into v_alloc from public.mes_stock_allocations where line_id = r.line_id and item_id = r.stock_item_id for update;
      if found and v_alloc.released_at is null then
        v_unres := least(r.reserved_qty, v_alloc.qty - v_alloc.used_qty);
        if v_unres > 0 then
          if v_alloc.qty - v_unres <= 0 then delete from public.mes_stock_allocations where line_id = r.line_id;
          else update public.mes_stock_allocations set qty = qty - v_unres where line_id = r.line_id; end if;
        end if;
      end if;
    end if;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (r.stock_item_id, -r.stocked_qty, 'out', '구매 입고 취소', concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer), '구매요청 입고 되돌림', actor);
  end if;
  update public.mes_purchase_requests
     set status = 'ordered', received_qty = 0, stocked_qty = 0, reserved_qty = 0, extra_qty = 0, received_by = null, received_at = null
   where id = p_id;
  return jsonb_build_object('unstocked', r.stocked_qty, 'unreserved', v_unres);
end;
$$;

revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) from public, anon;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) to authenticated;
revoke all on function public.unreceive_mes_purchase_request(uuid) from public, anon;
grant execute on function public.unreceive_mes_purchase_request(uuid) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261223150000_purchase_more.sql =====================
-- 구매 메뉴 추가 기능(2026-12-23 사용자 선택 "A로 전부 진행", 시안 docs/mockup/purchase-more.html)
--  2. 입고를 나눠서 기록: 입고할 때마다 mes_purchase_receipts에 한 줄. [입고 되돌리기]는 가장 마지막 입고만 되돌린다
--     (재고에서도 그 입고로 들어온 양만 빼고, 찜도 그 입고 몫만 푼다). 이미 입고된 요청은 지금까지 입고를 한 줄로 옮겨 둔다.
--  3. 구매처 관리: 구매처 숨기기(active), 거래 기록이 없는 구매처 지우기, 목록에 발주서 수 추가.
--  1. 재고 부족분 구매요청: 발주서 없이 재고 품목으로 바로 구매요청(order_id 없음, 화면에 "재고 보충").
--  4·5·6·7(단가 이력·납품 지연·월별 금액·자재 상태)은 기존 목록 함수 값으로 화면에서 계산한다(DB 변경 없음).
-- 바꾸는 기존 함수: receive_mes_purchase_request(5개 인자, 끝에 입고 기록 한 줄 추가·발주서 없는 요청 메모),
--                   unreceive_mes_purchase_request(전체 → 마지막 입고만), list_mes_purchase_vendors(숨김·발주서 수).
-- 기존 표는 칸만 더한다(mes_purchase_vendors.active). 새 표 1개(mes_purchase_receipts), 새 함수 4개.

create table if not exists public.mes_purchase_receipts (
    id bigint generated always as identity primary key,
    request_id uuid not null references public.mes_purchase_requests(id) on delete cascade,
    qty numeric not null check (qty > 0),
    over_qty numeric not null default 0 check (over_qty >= 0),
    extra_qty numeric not null default 0 check (extra_qty >= 0),
    stocked_qty numeric not null default 0 check (stocked_qty >= 0),
    reserved_qty numeric not null default 0 check (reserved_qty >= 0),
    stock_item_id uuid references public.mes_stock_items(id) on delete set null,
    received_by uuid references auth.users(id),
    received_at timestamp with time zone not null default now()
);
create index if not exists mes_purchase_receipts_req_idx on public.mes_purchase_receipts(request_id, received_at desc, id desc);
alter table public.mes_purchase_receipts enable row level security;
drop policy if exists mes_purchase_receipts_read on public.mes_purchase_receipts;
create policy mes_purchase_receipts_read on public.mes_purchase_receipts for select to authenticated using (true);
revoke all on public.mes_purchase_receipts from anon, authenticated;
grant select on public.mes_purchase_receipts to authenticated;

-- 이미 입고된 요청: 지금까지 입고를 한 줄로(되돌리면 예전처럼 전부 되돌아감)
insert into public.mes_purchase_receipts(request_id, qty, over_qty, extra_qty, stocked_qty, reserved_qty, stock_item_id, received_by, received_at)
select r.id, r.received_qty, greatest(0, r.received_qty - r.qty), r.extra_qty, r.stocked_qty, r.reserved_qty,
       case when r.stocked_qty > 0 then r.stock_item_id end, r.received_by, coalesce(r.received_at, r.ordered_at, r.requested_at)
  from public.mes_purchase_requests r
 where r.received_qty > 0
   and not exists(select from public.mes_purchase_receipts x where x.request_id = r.id);

alter table public.mes_purchase_vendors add column if not exists active boolean not null default true;

create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean, p_extra_to_stock boolean default false) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
  v_over numeric; v_main numeric; v_extra numeric := 0; v_xitem uuid; v_unit text; v_ref text; v_stocked numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  v_over := greatest(0, v_total - r.qty) - greatest(0, r.received_qty - r.qty);
  v_main := p_qty - v_over;
  select * into o from public.orders where id = r.order_id;
  v_ref := coalesce(nullif(concat_ws(' ', nullif(coalesce(o.order_no, r.order_no), ''), o.customer), ''), '재고 보충');

  if coalesce(p_to_stock, false) and v_main > 0 then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, v_main, 'in', '구매 입고', v_ref, '구매요청 입고', actor);
    v_stocked := v_main;
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(v_main, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(v_main, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;

  if coalesce(p_extra_to_stock, false) and v_over > 0 then
    v_xitem := coalesce(v_item, r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_xitem is null then
      v_unit := upper(btrim(coalesce(r.unit, '')));
      if v_unit not in ('M','EA','SET') then
        raise exception '단위가 "%"이라 재고 품목으로 만들 수 없습니다(M·EA·SET만). 남는 수량 재고 넣기를 끄고 입고하세요.', coalesce(r.unit, '');
      end if;
      if nullif(btrim(coalesce(r.item_code, '')), '') is not null and btrim(r.item_code) <> '00073'
         and exists(select from public.mes_stock_items s where upper(s.item_code) = upper(btrim(r.item_code))) then
        raise exception '품목코드 %가 다른 단위로 재고 품목에 있습니다. 품목관리에서 확인하세요.', r.item_code;
      end if;
      insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
      values (case when btrim(coalesce(r.item_code, '')) in ('', '00073') then null else btrim(r.item_code) end,
              r.item_name, coalesce(r.spec, ''), v_unit, '구매품', 0, '구매 입고 남는 수량으로 등록', true, actor)
      returning id into v_xitem;
    else
      update public.mes_stock_items set active = true where id = v_xitem and not active;
    end if;
    if v_item is not null and v_xitem <> v_item then raise exception '주문분과 남는 수량의 재고 품목이 다릅니다.'; end if;
    if r.stock_item_id is not null and r.stocked_qty > 0 and v_xitem <> r.stock_item_id then
      raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
    end if;
    perform 1 from public.mes_stock_items where id = v_xitem for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_xitem, v_over, 'in', '구매 입고', v_ref, '주문보다 더 들어온 수량', actor);
    v_extra := v_over;
    v_stocked := v_stocked + v_over;
    v_item := v_xitem;
  end if;

  -- 한 요청의 재고 품목은 하나(앞 입고와 다른 품목으로 넣으면 되돌리기가 꼬임)
  if v_stocked > 0 and r.stock_item_id is not null and r.stocked_qty > 0 and v_item <> r.stock_item_id then
    raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
  end if;

  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         stocked_qty = stocked_qty + v_stocked, reserved_qty = reserved_qty + v_add, extra_qty = extra_qty + v_extra,
         received_by = actor, received_at = now()
   where id = p_id;
  insert into public.mes_purchase_receipts(request_id, qty, over_qty, extra_qty, stocked_qty, reserved_qty, stock_item_id, received_by)
  values (p_id, p_qty, v_over, v_extra, v_stocked, v_add, case when v_stocked > 0 then v_item end, actor);
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_stocked > 0, 'reserved', v_add, 'extra', v_extra, 'over', v_over);
end;
$$;

-- 입고 되돌리기: 가장 마지막 입고 한 번만. 돌려주는 값 {qty, unstocked, unreserved, left(남은 입고 수)}
create or replace function public.unreceive_mes_purchase_request(p_id uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.mes_purchase_requests; rc public.mes_purchase_receipts; prev public.mes_purchase_receipts;
  o public.orders; v_alloc public.mes_stock_allocations; v_on_hand numeric; v_unres numeric := 0; v_left integer;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 되돌리기 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.received_qty <= 0 or r.status not in ('received','ordered') then raise exception '입고된 요청만 되돌릴 수 있습니다.'; end if;
  select * into rc from public.mes_purchase_receipts where request_id = p_id order by received_at desc, id desc limit 1 for update;
  if not found then raise exception '입고 기록이 없습니다. 관리자에게 알려 주세요.'; end if;
  if rc.stocked_qty > 0 and rc.stock_item_id is not null then
    perform 1 from public.mes_stock_items where id = rc.stock_item_id for update;
    v_on_hand := public.mes_stock_on_hand(rc.stock_item_id);
    if v_on_hand < rc.stocked_qty then
      raise exception '이 입고로 들어온 % 중 일부가 이미 재고에서 나갔습니다(지금 재고 %). 재고관리에서 먼저 확인하세요.', rc.stocked_qty, v_on_hand;
    end if;
    if rc.reserved_qty > 0 and r.line_id is not null then
      select * into v_alloc from public.mes_stock_allocations where line_id = r.line_id and item_id = rc.stock_item_id for update;
      if found and v_alloc.released_at is null then
        v_unres := least(rc.reserved_qty, v_alloc.qty - v_alloc.used_qty);
        if v_unres > 0 then
          if v_alloc.qty - v_unres <= 0 then delete from public.mes_stock_allocations where line_id = r.line_id;
          else update public.mes_stock_allocations set qty = qty - v_unres where line_id = r.line_id; end if;
        end if;
      end if;
    end if;
    select * into o from public.orders where id = r.order_id;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (rc.stock_item_id, -rc.stocked_qty, 'out', '구매 입고 취소',
            coalesce(nullif(concat_ws(' ', nullif(coalesce(o.order_no, r.order_no), ''), o.customer), ''), '재고 보충'), '구매요청 입고 되돌림', actor);
  end if;
  delete from public.mes_purchase_receipts where id = rc.id;
  select * into prev from public.mes_purchase_receipts where request_id = p_id order by received_at desc, id desc limit 1;
  select count(*) into v_left from public.mes_purchase_receipts where request_id = p_id;
  update public.mes_purchase_requests
     set status = 'ordered', received_qty = greatest(0, received_qty - rc.qty), stocked_qty = greatest(0, stocked_qty - rc.stocked_qty),
         reserved_qty = greatest(0, reserved_qty - rc.reserved_qty), extra_qty = greatest(0, extra_qty - rc.extra_qty),
         received_by = prev.received_by, received_at = prev.received_at
   where id = p_id;
  return jsonb_build_object('qty', rc.qty, 'unstocked', rc.stocked_qty, 'unreserved', v_unres, 'left', v_left);
end;
$$;

-- 입고 기록(한 요청). 화면 "입고 기록" 창
create or replace function public.list_mes_purchase_receipts(p_request_id uuid) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'qty', x.qty, 'over_qty', x.over_qty, 'extra_qty', x.extra_qty,
      'stocked_qty', x.stocked_qty, 'reserved_qty', x.reserved_qty, 'received_at', x.received_at, 'receiver', coalesce(p.display_name, ''))
      order by x.received_at, x.id), '[]'::jsonb)
    from public.mes_purchase_receipts x
    left join public.profiles p on p.user_id = x.received_by
   where auth.uid() is not null and x.request_id = p_request_id
$$;

-- 구매처 목록: 숨김 여부·발주서 수 추가(사용 중 먼저, 최근에 쓴 순)
create or replace function public.list_mes_purchase_vendors() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'cust_cd', v.cust_cd, 'name', v.name, 'contact', v.contact, 'phone', v.phone,
      'fax', v.fax, 'email', v.email, 'memo', v.memo, 'last_at', l.last_at, 'active', v.active, 'po_count', coalesce(l.n, 0))
      order by v.active desc, l.last_at desc nulls last, v.name), '[]'::jsonb)
    from public.mes_purchase_vendors v
    left join (select vendor_id, max(sent_at) last_at, count(*) n from public.mes_purchase_orders group by vendor_id) l on l.vendor_id = v.id
   where auth.uid() is not null
$$;

create or replace function public.set_mes_purchase_vendor_active(p_id uuid, p_active boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  update public.mes_purchase_vendors set active = coalesce(p_active, true), updated_at = now() where id = p_id;
  if not found then raise exception '구매처가 없습니다.'; end if;
end;
$$;

-- 구매처 지우기: 구매발주서·구매요청에 한 번도 안 쓴 곳만(쓴 곳은 숨기기)
create or replace function public.delete_mes_purchase_vendor(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '구매처를 바꿀 권한이 없습니다(관리자·생산관리).'; end if;
  if exists(select from public.mes_purchase_orders where vendor_id = p_id) or exists(select from public.mes_purchase_requests where vendor_id = p_id) then
    raise exception '구매발주서를 보낸 적이 있는 구매처는 지울 수 없습니다. [숨기기]를 쓰세요.';
  end if;
  delete from public.mes_purchase_vendors where id = p_id;
  if not found then raise exception '구매처가 없습니다.'; end if;
end;
$$;

-- 재고 보충 구매요청(발주서 없이). p_items = [{stock_item_id, qty, need_date}]. 올린 건수를 돌려준다
create or replace function public.create_mes_stock_purchase_requests(p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); x jsonb; s public.mes_stock_items; v_qty numeric; n integer := 0;
begin
  if actor is null or not public.can_plan_work() then raise exception '구매요청할 권한이 없습니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '구매요청할 품목을 고르세요.'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception '한 번에 너무 많습니다.'; end if;
  if length(coalesce(p_memo,'')) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into s from public.mes_stock_items where id = nullif(x->>'stock_item_id','')::uuid;
    if not found then raise exception '재고 품목이 없습니다.'; end if;
    v_qty := nullif(x->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 요청 수량을 확인하세요.', s.item_name; end if;
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by)
    values (null, null, '', null, s.item_code, s.item_name, coalesce(s.spec,''), s.unit, v_qty, nullif(x->>'need_date','')::date,
            btrim(coalesce(p_memo,'')), s.id, actor);
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) from public, anon;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) to authenticated;
revoke all on function public.unreceive_mes_purchase_request(uuid) from public, anon;
grant execute on function public.unreceive_mes_purchase_request(uuid) to authenticated;
revoke all on function public.list_mes_purchase_receipts(uuid) from public, anon;
grant execute on function public.list_mes_purchase_receipts(uuid) to authenticated;
revoke all on function public.list_mes_purchase_vendors() from public, anon;
grant execute on function public.list_mes_purchase_vendors() to authenticated;
revoke all on function public.set_mes_purchase_vendor_active(uuid, boolean) from public, anon;
grant execute on function public.set_mes_purchase_vendor_active(uuid, boolean) to authenticated;
revoke all on function public.delete_mes_purchase_vendor(uuid) from public, anon;
grant execute on function public.delete_mes_purchase_vendor(uuid) to authenticated;
revoke all on function public.create_mes_stock_purchase_requests(jsonb, text) from public, anon;
grant execute on function public.create_mes_stock_purchase_requests(jsonb, text) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261223180000_dispatch_more.sql =====================
-- 출고관리 추가 기능(2026-12-23 사용자 선택: 전부 A, 시안 docs/mockup/dispatch-more.html)
--  2. 차량·송장 기록: dispatch_requests에 칸 추가(차량번호·기사·연락처·차 종류·운임·운임 부담·택배사·송장번호·박스 수)
--  3. 출고완료 되돌리기: undo_mes_dispatch — 출고완료 → 진행중, 그때 빠진 재고·예약을 되돌리고 자동으로 된 완료 표시만 풂
--  5. 상차 확인: ship_mes_dispatch — 실은 수량대로 출고완료(원래 요청 수량은 load_before에 남겨 되돌릴 때 씀)
--  6. 출고 사진·인수증: 표 mes_dispatch_photos + 비공개 저장소 mes-dispatch-photos
--  7. 요청 수정: edit_mes_dispatch_request — 방식·하차·주소·수량, 바뀐 기록 mes_dispatch_changes, 출고팀 확인 뒤 고치면 edit_unseen
--  1·4·8(인쇄·오늘 나갈 것·출고 현황)은 DB 변경 없음
-- 기존 함수는 바꾸지 않는다(process_dispatch_request를 그대로 불러 씀). 기존 데이터 변경 없음. 두 번 적용해도 됨.

alter table public.dispatch_requests
  add column if not exists car_no text not null default '',
  add column if not exists driver_name text not null default '',
  add column if not exists driver_phone text not null default '',
  add column if not exists car_type text not null default '',
  add column if not exists carrier text not null default '',
  add column if not exists tracking_no text not null default '',
  add column if not exists box_qty integer,
  add column if not exists freight_cost numeric,
  add column if not exists freight_payer text not null default '',
  add column if not exists load_before jsonb,
  add column if not exists edited_at timestamp with time zone,
  add column if not exists edit_unseen boolean not null default false;

create table if not exists public.mes_dispatch_changes (
    id bigint generated always as identity primary key,
    request_id uuid not null references public.dispatch_requests(id) on delete cascade,
    kind text not null check (kind in ('edit','load','undo')),
    changes jsonb not null default '[]'::jsonb,
    reason text not null default '' check (length(reason) <= 500),
    changed_by uuid references auth.users(id),
    changed_at timestamp with time zone not null default now()
);
create index if not exists mes_dispatch_changes_req_idx on public.mes_dispatch_changes(request_id, changed_at desc);

create table if not exists public.mes_dispatch_photos (
    id uuid primary key default gen_random_uuid(),
    request_id uuid not null references public.dispatch_requests(id) on delete cascade,
    kind text not null check (kind in ('상차','인수증')),
    storage_path text not null unique,
    uploaded_by uuid references auth.users(id),
    uploaded_at timestamp with time zone not null default now(),
    check (left(storage_path, 37) = request_id::text || '/')
);
create index if not exists mes_dispatch_photos_req_idx on public.mes_dispatch_photos(request_id);

alter table public.mes_dispatch_changes enable row level security;
alter table public.mes_dispatch_photos enable row level security;
drop policy if exists mes_dispatch_changes_read on public.mes_dispatch_changes;
create policy mes_dispatch_changes_read on public.mes_dispatch_changes for select to authenticated using (true);
drop policy if exists mes_dispatch_photos_read on public.mes_dispatch_photos;
create policy mes_dispatch_photos_read on public.mes_dispatch_photos for select to authenticated using (true);
revoke all on public.mes_dispatch_changes, public.mes_dispatch_photos from anon, authenticated;
grant select on public.mes_dispatch_changes, public.mes_dispatch_photos to authenticated;

-- 출고 처리할 수 있는 사람 = 관리자 + 출하 담당(process_dispatch_request와 같은 기준)
create or replace function public.can_handle_dispatch() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(select from public.profiles where user_id = auth.uid() and role = 'admin')
      or exists(select from public.dispatch_handlers where user_id = auth.uid())
$$;
-- 출고 정보(차량·송장·사진)를 적을 수 있는 사람 = 위 + 영업
create or replace function public.can_note_dispatch() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select public.can_handle_dispatch() or exists(select from public.profiles where user_id = auth.uid() and role = 'sales')
$$;

-- 2. 차량·송장
create or replace function public.save_mes_dispatch_info(p_id uuid, p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare r public.dispatch_requests; v_cost numeric; v_box integer; k text;
begin
  if auth.uid() is null or not public.can_note_dispatch() then raise exception '차량·송장을 적을 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '잘못된 요청입니다.'; end if;
  foreach k in array array['car_no','driver_name','driver_phone','car_type','carrier','tracking_no','freight_payer'] loop
    if length(coalesce(p->>k,'')) > 60 then raise exception '너무 깁니다(60자까지).'; end if;
  end loop;
  if coalesce(p->>'freight_payer','') not in ('','우리 회사','거래처') then raise exception '운임 부담을 확인하세요.'; end if;
  v_cost := nullif(btrim(p->>'freight_cost'),'')::numeric;
  if v_cost < 0 or v_cost >= 1000000000 then raise exception '운임을 확인하세요.'; end if;
  v_box := nullif(btrim(p->>'box_qty'),'')::integer;
  if v_box < 0 or v_box > 100000 then raise exception '박스 수를 확인하세요.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status in ('cancelled','rejected') then raise exception '취소·반려된 요청에는 적을 수 없습니다.'; end if;
  update public.dispatch_requests set
    car_no = case when r.method='vehicle' then btrim(coalesce(p->>'car_no','')) else '' end,
    driver_name = case when r.method='vehicle' then btrim(coalesce(p->>'driver_name','')) else '' end,
    driver_phone = case when r.method='vehicle' then btrim(coalesce(p->>'driver_phone','')) else '' end,
    car_type = case when r.method='vehicle' then btrim(coalesce(p->>'car_type','')) else '' end,
    carrier = case when r.method='parcel' then btrim(coalesce(p->>'carrier','')) else '' end,
    tracking_no = case when r.method='parcel' then btrim(coalesce(p->>'tracking_no','')) else '' end,
    box_qty = case when r.method='parcel' then v_box end,
    freight_cost = v_cost,
    freight_payer = coalesce(p->>'freight_payer','')
  where id = p_id;
end;
$$;

-- 7. 요청 수정. p = {method, parcel_type, address, unload_at, unload_type, sender_info, recipient_info, items:[{line_id, qty}]}
--    품목은 줄이거나 빼거나 수량만 바꿈(새 품목 추가는 예전처럼 발주서 조회 → 기존 요청에 추가)
create or replace function public.edit_mes_dispatch_request(p_id uuid, p jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; ch jsonb := '[]'::jsonb; i record; v_qty numeric; v_other numeric; v_left integer;
  v_method text := p->>'method'; v_ptype text; v_addr text := btrim(coalesce(p->>'address','')); v_unload timestamptz; v_utype text; v_send text; v_recv text;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.created_by is distinct from actor and not exists(select from public.profiles where user_id = actor and role in ('admin','sales')) then raise exception '출고요청을 고칠 권한이 없습니다(관리자·영업·요청한 사람).'; end if;
  if r.status not in ('requested','confirmed') then raise exception '출고요청·진행중일 때만 고칠 수 있습니다.'; end if;
  if v_method is null or v_method not in ('vehicle','parcel') or v_addr = '' or length(v_addr) > 1000 then raise exception '출고방식과 주소를 확인하세요.'; end if;
  if v_method = 'vehicle' then
    v_unload := nullif(p->>'unload_at','')::timestamptz; v_utype := nullif(p->>'unload_type','');
    if v_unload is null then raise exception '하차 일시를 넣으세요.'; end if;
    if v_utype is not null and v_utype not in ('당착','야상') then raise exception '도착 구분은 당착 또는 야상만 고를 수 있습니다'; end if;
  else
    v_ptype := p->>'parcel_type'; v_send := btrim(coalesce(p->>'sender_info','')); v_recv := btrim(coalesce(p->>'recipient_info',''));
    if v_ptype is null or v_ptype not in ('현불택배','착불택배','현불화물','착불화물') or v_send = '' or v_recv = '' then raise exception '택배·화물 정보를 확인하세요.'; end if;
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception '품목을 하나 이상 남기세요.'; end if;
  if (select count(*) <> count(distinct x->>'line_id') from jsonb_array_elements(p->'items') x) then raise exception '중복 품목이 포함되었습니다'; end if;
  if exists(select from jsonb_array_elements(p->'items') x where not exists(select from public.dispatch_request_items d where d.request_id = p_id and d.line_id = (x->>'line_id')::uuid))
    then raise exception '다른 사람이 품목을 바꿨습니다. 새로고침한 뒤 다시 하세요.'; end if;
  -- 같은 발주서의 다른 출고요청과 수량이 겹치지 않게 발주서를 잠금(create_dispatch_request와 같음)
  perform 1 from public.orders o where o.id in (select l.order_id from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id where d.request_id = p_id) order by o.id for update;

  if (v_method, coalesce(v_ptype,'')) is distinct from (r.method, coalesce(r.parcel_type,'')) then
    ch := ch || jsonb_build_object('label','출고방식','before',case when r.method='vehicle' then '배차출고' else r.parcel_type end,'after',case when v_method='vehicle' then '배차출고' else v_ptype end); end if;
  if coalesce(v_utype,'') <> coalesce(r.unload_type,'') then ch := ch || jsonb_build_object('label','도착 구분','before',coalesce(r.unload_type,''),'after',coalesce(v_utype,'')); end if;
  if v_unload is distinct from r.unload_at then
    ch := ch || jsonb_build_object('label','하차일시','before',coalesce(to_char(r.unload_at at time zone 'Asia/Seoul','MM-DD HH24:MI'),''),'after',coalesce(to_char(v_unload at time zone 'Asia/Seoul','MM-DD HH24:MI'),'')); end if;
  if v_addr <> r.address then ch := ch || jsonb_build_object('label','주소','before',r.address,'after',v_addr); end if;
  if coalesce(v_send,'') <> coalesce(r.sender_info,'') then ch := ch || jsonb_build_object('label','발화주','before',coalesce(r.sender_info,''),'after',coalesce(v_send,'')); end if;
  if coalesce(v_recv,'') <> coalesce(r.recipient_info,'') then ch := ch || jsonb_build_object('label','수화주','before',coalesce(r.recipient_info,''),'after',coalesce(v_recv,'')); end if;

  for i in select d.line_id, d.qty, l.item_name, l.spec, l.order_qty, x.v->>'qty' as nq, x.v is not null as keep
             from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id
             left join lateral (select v from jsonb_array_elements(p->'items') v where (v->>'line_id')::uuid = d.line_id) x on true
            where d.request_id = p_id order by l.line_no loop
    if not i.keep then
      delete from public.dispatch_request_items where request_id = p_id and line_id = i.line_id;
      ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')), 'before', trim_scale(i.qty)::text, 'after', '뺌');
      continue;
    end if;
    v_qty := nullif(i.nq,'')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception '%: 수량을 확인하세요.', i.item_name; end if;
    if v_qty <> i.qty then
      select coalesce(sum(d2.qty),0) into v_other from public.dispatch_request_items d2 join public.dispatch_requests r2 on r2.id = d2.request_id
       where d2.line_id = i.line_id and d2.request_id <> p_id and r2.status not in ('cancelled','rejected');
      if v_qty > i.qty and v_other + v_qty > i.order_qty then raise exception '%: 발주수량을 넘습니다(다른 출고요청 % 포함, 발주 %).', i.item_name, trim_scale(v_other), trim_scale(i.order_qty); end if;
      update public.dispatch_request_items set qty = v_qty where request_id = p_id and line_id = i.line_id;
      ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')) || ' 수량', 'before', trim_scale(i.qty)::text, 'after', trim_scale(v_qty)::text);
    end if;
  end loop;
  select count(*) into v_left from public.dispatch_request_items where request_id = p_id;
  if v_left = 0 then raise exception '품목을 하나 이상 남기세요.'; end if;
  if jsonb_array_length(ch) = 0 then return ch; end if;

  update public.dispatch_requests set method = v_method, parcel_type = v_ptype, address = v_addr, unload_at = v_unload, unload_type = v_utype,
    sender_info = v_send, recipient_info = v_recv, edited_at = now(), edit_unseen = edit_unseen or r.status = 'confirmed',
    car_no = case when v_method='vehicle' then car_no else '' end, driver_name = case when v_method='vehicle' then driver_name else '' end,
    driver_phone = case when v_method='vehicle' then driver_phone else '' end, car_type = case when v_method='vehicle' then car_type else '' end,
    carrier = case when v_method='parcel' then carrier else '' end, tracking_no = case when v_method='parcel' then tracking_no else '' end,
    box_qty = case when v_method='parcel' then box_qty end
  where id = p_id;
  insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'edit', ch, actor);
  return ch;
end;
$$;

-- 출고팀이 "바뀐 것 확인"을 누름
create or replace function public.ack_mes_dispatch_edit(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handle_dispatch() then raise exception '출하 담당자 또는 관리자만 확인할 수 있습니다.'; end if;
  update public.dispatch_requests set edit_unseen = false where id = p_id;
end;
$$;

-- 5. 상차 확인 → 실은 수량대로 출고완료. p_items = [{line_id, qty}] (0 = 안 실음). 빠진 품목이 있으면 거절
create or replace function public.ship_mes_dispatch(p_id uuid, p_items jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := auth.uid(); r public.dispatch_requests; before jsonb; ch jsonb := '[]'::jsonb; i record; v_qty numeric; v_sum numeric := 0;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 처리할 수 있습니다'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception '잘못된 요청입니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status <> 'confirmed' then raise exception '진행중(출고팀 확인) 상태에서만 출고완료할 수 있습니다.'; end if;
  if r.edit_unseen then raise exception '요청 내용이 수정되었습니다. 상세에서 [바뀐 것 확인]을 먼저 누르세요.'; end if;
  if (select count(*) from public.dispatch_request_items where request_id = p_id) <> jsonb_array_length(p_items)
     or exists(select from public.dispatch_request_items d where d.request_id = p_id and not exists(select from jsonb_array_elements(p_items) x where (x->>'line_id')::uuid = d.line_id))
    then raise exception '다른 사람이 품목을 바꿨습니다. 새로고침한 뒤 다시 하세요.'; end if;
  select jsonb_agg(jsonb_build_object('line_id', line_id, 'qty', qty)) into before from public.dispatch_request_items where request_id = p_id;
  for i in select d.line_id, d.qty, l.item_name, l.spec, x.v->>'qty' as nq from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id
            join lateral (select v from jsonb_array_elements(p_items) v where (v->>'line_id')::uuid = d.line_id) x on true where d.request_id = p_id order by l.line_no loop
    v_qty := nullif(i.nq,'')::numeric;
    if v_qty is null or v_qty < 0 or v_qty > i.qty then raise exception '%: 실은 수량은 0부터 요청 수량(%)까지입니다.', i.item_name, trim_scale(i.qty); end if;
    v_sum := v_sum + v_qty;
    if v_qty = i.qty then continue; end if;
    ch := ch || jsonb_build_object('label', concat_ws(' ', i.item_name, nullif(i.spec,'')), 'before', trim_scale(i.qty)::text, 'after', case when v_qty = 0 then '안 실음' else trim_scale(v_qty)::text end);
    if v_qty = 0 then delete from public.dispatch_request_items where request_id = p_id and line_id = i.line_id;
    else update public.dispatch_request_items set qty = v_qty where request_id = p_id and line_id = i.line_id; end if;
  end loop;
  if v_sum <= 0 then raise exception '실은 품목이 없습니다.'; end if;
  if jsonb_array_length(ch) > 0 then
    update public.dispatch_requests set load_before = before where id = p_id;
    insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'load', ch, actor);
  end if;
  perform public.process_dispatch_request(p_id, 'dispatched', null);
  return ch;
end;
$$;

-- 3. 출고완료 되돌리기 → 진행중. 출하 담당은 3일 안, 관리자는 언제나
create or replace function public.undo_mes_dispatch(p_id uuid, p_reason text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; m record; x jsonb; v_other numeric; v_total numeric; v_qty numeric; v_now numeric;
  v_ready integer; ch jsonb := '[]'::jsonb; v_shipped boolean;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 되돌릴 수 있습니다'; end if;
  if length(btrim(coalesce(p_reason,''))) not between 2 and 500 then raise exception '되돌리는 이유를 2자 이상 적으세요.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if r.status <> 'dispatched' then raise exception '출고완료된 요청만 되돌릴 수 있습니다.'; end if;
  if not exists(select from public.profiles where user_id = actor and role = 'admin') and coalesce(r.dispatched_at, '-infinity'::timestamptz) < now() - interval '3 days' then
    raise exception '출고완료하고 3일이 지난 요청은 관리자만 되돌릴 수 있습니다.'; end if;
  perform 1 from public.orders o where o.id in (select l.order_id from public.order_lines l where l.id in
    (select d.line_id from public.dispatch_request_items d where d.request_id = p_id union select (b->>'line_id')::uuid from jsonb_array_elements(coalesce(r.load_before,'[]'::jsonb)) b)) order by o.id for update;

  -- 재고: 이 출고로 빠진 만큼(되돌렸다 다시 출고한 것까지 합계로) 다시 넣고 예약도 되살림
  for m in select s.item_id, s.line_id, -sum(s.qty) as out_qty, it.item_name, it.spec, it.unit
             from public.mes_stock_moves s join public.mes_stock_items it on it.id = s.item_id
            where s.dispatch_request_id = p_id group by s.item_id, s.line_id, it.item_name, it.spec, it.unit having sum(s.qty) < 0 order by s.item_id loop
    perform 1 from public.mes_stock_items where id = m.item_id for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, line_id, dispatch_request_id, created_by)
    select m.item_id, m.out_qty, 'in', '출고완료 되돌림', concat_ws(' ', o.order_no, o.customer), btrim(p_reason), m.line_id, p_id, actor
      from (select 1) z left join public.order_lines l on l.id = m.line_id left join public.orders o on o.id = l.order_id;
    update public.mes_stock_allocations set used_qty = greatest(0, used_qty - m.out_qty) where line_id = m.line_id and item_id = m.item_id;
    ch := ch || jsonb_build_object('label', '재고 ' || concat_ws(' ', m.item_name, nullif(m.spec,'')), 'before', '', 'after', '+' || trim_scale(m.out_qty)::text || ' ' || m.unit);
  end loop;

  -- 출고완료 때 자동으로 된 완료 표시만 풂(트리거가 같은 순간에 기록 → 시각이 똑같음). 손으로 누른 것은 그대로
  delete from public.mes_line_ready y using public.dispatch_request_items d where d.request_id = p_id and y.line_id = d.line_id and y.ready_at = r.dispatched_at;
  get diagnostics v_ready = row_count;
  if v_ready > 0 then ch := ch || jsonb_build_object('label', '품목 완료 표시', 'before', '완료', 'after', v_ready::text || '품목 풀림'); end if;

  update public.dispatch_requests set status = 'confirmed', dispatched_at = null, dispatched_by = null, load_before = null where id = p_id;

  -- 덜 실어 줄었던 수량을 원래 요청 수량으로(그사이 다른 요청에 들어갔으면 남은 만큼만)
  for x in select * from jsonb_array_elements(coalesce(r.load_before,'[]'::jsonb)) loop
    select l.order_qty into v_total from public.order_lines l where l.id = (x->>'line_id')::uuid;
    if not found then continue; end if;
    select coalesce(sum(d.qty),0) into v_other from public.dispatch_request_items d join public.dispatch_requests q on q.id = d.request_id
     where d.line_id = (x->>'line_id')::uuid and d.request_id <> p_id and q.status not in ('cancelled','rejected');
    select coalesce(max(d.qty),0) into v_now from public.dispatch_request_items d where d.request_id = p_id and d.line_id = (x->>'line_id')::uuid;
    v_qty := greatest(v_now, least((x->>'qty')::numeric, v_total - v_other));
    if v_qty <= 0 or v_qty = v_now then continue; end if;
    insert into public.dispatch_request_items(request_id, line_id, qty) values (p_id, (x->>'line_id')::uuid, v_qty)
      on conflict (request_id, line_id) do update set qty = excluded.qty;
  end loop;

  insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (p_id, 'dispatched', 'confirmed', btrim(p_reason), actor);
  insert into public.mes_dispatch_changes(request_id, kind, changes, reason, changed_by) values (p_id, 'undo', ch, btrim(p_reason), actor);
  select exists(select from public.dispatch_request_items d join public.order_lines l on l.id = d.line_id join public.orders o on o.id = l.order_id where d.request_id = p_id and o.shipment_status = 'shipped') into v_shipped;
  return jsonb_build_object('changes', ch, 'order_shipped', v_shipped);
end;
$$;

-- 상세 창: 바뀐 기록 + 사진(이름 포함)
create or replace function public.get_mes_dispatch_detail(p_id uuid) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select jsonb_build_object(
    'changes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'changes', c.changes, 'reason', c.reason, 'at', c.changed_at, 'by', coalesce(p.display_name,'')) order by c.changed_at desc, c.id desc)
       from public.mes_dispatch_changes c left join public.profiles p on p.user_id = c.changed_by where c.request_id = p_id), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'path', f.storage_path, 'at', f.uploaded_at, 'by', coalesce(p.display_name,''), 'mine', f.uploaded_by = auth.uid()) order by f.uploaded_at, f.id)
       from public.mes_dispatch_photos f left join public.profiles p on p.user_id = f.uploaded_by where f.request_id = p_id), '[]'::jsonb),
    'done_by', (select p.display_name from public.dispatch_requests q join public.profiles p on p.user_id = q.dispatched_by where q.id = p_id))
   where auth.uid() is not null
$$;
-- 목록 📷 숫자: {요청 id: 장수}
create or replace function public.count_mes_dispatch_photos() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_object_agg(request_id, n), '{}'::jsonb) from (select request_id, count(*) n from public.mes_dispatch_photos where auth.uid() is not null group by request_id) t
$$;

-- 6. 사진
create or replace function public.add_mes_dispatch_photo(p_request_id uuid, p_kind text, p_path text) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.can_note_dispatch() then raise exception '사진을 올릴 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  perform 1 from public.dispatch_requests where id = p_request_id and status not in ('cancelled','rejected') for update;
  if not found then raise exception '출고요청이 없거나 취소·반려되었습니다.'; end if;
  if (select count(*) from public.mes_dispatch_photos where request_id = p_request_id) >= 30 then raise exception '사진은 한 요청에 30장까지입니다.'; end if;
  insert into public.mes_dispatch_photos(request_id, kind, storage_path, uploaded_by) values (p_request_id, p_kind, p_path, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
create or replace function public.delete_mes_dispatch_photo(p_id uuid) returns text
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_path text;
begin
  delete from public.mes_dispatch_photos where id = p_id and (uploaded_by = auth.uid() or public.is_admin()) returning storage_path into v_path;
  if v_path is null then raise exception '올린 사람이나 관리자만 지울 수 있습니다.'; end if;
  return v_path;
end;
$$;

revoke all on function public.can_handle_dispatch(), public.can_note_dispatch(), public.save_mes_dispatch_info(uuid, jsonb), public.edit_mes_dispatch_request(uuid, jsonb), public.ack_mes_dispatch_edit(uuid),
  public.ship_mes_dispatch(uuid, jsonb), public.undo_mes_dispatch(uuid, text), public.get_mes_dispatch_detail(uuid), public.count_mes_dispatch_photos(), public.add_mes_dispatch_photo(uuid, text, text), public.delete_mes_dispatch_photo(uuid) from public, anon;
grant execute on function public.can_handle_dispatch(), public.can_note_dispatch(), public.save_mes_dispatch_info(uuid, jsonb), public.edit_mes_dispatch_request(uuid, jsonb), public.ack_mes_dispatch_edit(uuid),
  public.ship_mes_dispatch(uuid, jsonb), public.undo_mes_dispatch(uuid, text), public.get_mes_dispatch_detail(uuid), public.count_mes_dispatch_photos(), public.add_mes_dispatch_photo(uuid, text, text), public.delete_mes_dispatch_photo(uuid) to authenticated;

-- 사진 저장소(비공개, 10MB, 사진만). 보기 = 로그인한 직원, 올리기 = 관리자·영업·출하 담당, 지우기 = 올린 사람·관리자
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mes-dispatch-photos', 'mes-dispatch-photos', false, 10485760, '{image/jpeg,image/png,image/webp}') on conflict (id) do nothing;
drop policy if exists "mes dispatch photos read" on storage.objects;
create policy "mes dispatch photos read" on storage.objects for select to authenticated
  using (bucket_id = 'mes-dispatch-photos' and exists(select 1 from public.profiles p where p.user_id = (select auth.uid())));
drop policy if exists "mes dispatch photos insert" on storage.objects;
create policy "mes dispatch photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'mes-dispatch-photos' and public.can_note_dispatch());
drop policy if exists "mes dispatch photos delete" on storage.objects;
create policy "mes dispatch photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'mes-dispatch-photos' and (owner_id = (select auth.uid())::text or public.is_admin()));

notify pgrst, 'reload schema';

-- ===================== 20261227090000_finish_defects.sql =====================
-- 후처리 관리 헛점 고치기(2026-12-27, 사용자 선택 시안 finish-gaps B)
--   1) 입고 때 불량·분실 수량을 따로 적는다. 그만큼은 "진행중"에서 끝나고 "보낼 품목"에 다시 나온다(불량 = 재작업, 분실 = 새로 제작).
--   2) 후처리 구분에 '도금 + 도장'(both)을 더한다. 도장은 도금에서 정상으로 돌아온 수량만큼만 보낼 수 있다.
--   3) "안 보내도 됨" 기록(mes_finish_skips). 되돌릴 수 있다.
-- 기존 기록은 바꾸지 않는다(칸 추가 기본값 0/false). 함수 이름·인자는 그대로라 예전 화면도 계속 쓸 수 있다.
-- 완료 체크·출고는 막지 않는다(화면에서 알려 주기만 한다).

alter table public.mes_finish_kinds drop constraint if exists mes_finish_kinds_kind_check;
alter table public.mes_finish_kinds add constraint mes_finish_kinds_kind_check check (kind in ('plate','paint','both','none'));

-- 도금을 마친 뒤 이어서 보낸 도장인지(도금 입고를 취소할 때 확인용)
alter table public.mes_finish_shipments add column if not exists after_plate boolean not null default false;

-- qty = 정상으로 받은 수량. 전부 불량·분실이면 0일 수 있다
alter table public.mes_finish_receipts add column if not exists bad numeric not null default 0;
alter table public.mes_finish_receipts add column if not exists lost numeric not null default 0;
alter table public.mes_finish_receipts drop constraint if exists mes_finish_receipts_qty_check;
alter table public.mes_finish_receipts drop constraint if exists mes_finish_receipts_amount_check;
alter table public.mes_finish_receipts add constraint mes_finish_receipts_amount_check check (qty >= 0 and bad >= 0 and lost >= 0 and qty + bad + lost > 0);

-- "안 보내도 됨"
create table if not exists public.mes_finish_skips (
    id uuid primary key default gen_random_uuid(),
    line_id uuid not null references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint')),
    qty numeric not null check (qty > 0),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_skips_line_idx on public.mes_finish_skips(line_id);
alter table public.mes_finish_skips enable row level security;
revoke all on public.mes_finish_skips from anon, authenticated;

-- 아직 업체에 있는 수량 = 보낸 것 - (정상 + 불량 + 분실)
create or replace function public.mes_finish_left(p_shipment_id uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select s.qty - coalesce((select sum(r.qty+r.bad+r.lost) from public.mes_finish_receipts r where r.shipment_id=s.id and r.cancelled_at is null),0)
  from public.mes_finish_shipments s where s.id=p_shipment_id and s.cancelled_at is null;
$$;

-- 이미 해결된 수량 = 보낸 것 - 불량 - 분실 + 안 보내도 됨. 주문 수량에서 이 값을 뺀 것이 "보낼 수량"
create or replace function public.mes_finish_settled(p_line_id uuid, p_kind text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce((select sum(s.qty) from public.mes_finish_shipments s where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null),0)
       - coalesce((select sum(r.bad+r.lost) from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id
           where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null and r.cancelled_at is null),0)
       + coalesce((select sum(k.qty) from public.mes_finish_skips k where k.line_id=p_line_id and k.kind=p_kind and k.cancelled_at is null),0);
$$;

-- 정상으로 돌아온 수량
create or replace function public.mes_finish_good(p_line_id uuid, p_kind text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(r.qty),0) from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id
   where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null and r.cancelled_at is null;
$$;

create or replace function public.set_mes_finish_kind(p_line_ids uuid[], p_kind text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리 구분을 바꿀 권한이 없습니다.'; end if;
  if p_line_ids is null or cardinality(p_line_ids) not between 1 and 500 then raise exception '품목을 선택하세요.'; end if;
  if p_kind is null then
    delete from public.mes_finish_kinds where line_id = any(p_line_ids);
  else
    if p_kind not in ('plate','paint','both','none') then raise exception '후처리 구분이 올바르지 않습니다.'; end if;
    insert into public.mes_finish_kinds(line_id, kind, set_by)
      select l.id, p_kind, actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do update set kind=excluded.kind, set_by=excluded.set_by, set_at=now();
  end if;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 보내기. p_items = [{"line_id","kind","vendor","qty","after_plate"}]. after_plate = 도금 다음 도장
create or replace function public.send_mes_finish(p_items jsonb, p_sent_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  o public.orders;
  q numeric;
  away numeric;
  room numeric;
  after_p boolean;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 보낼 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '보낼 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_sent_on is null or p_sent_on > current_date+1 then raise exception '보낸 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update; -- 같은 품목을 동시에 보내지 못하게
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    select * into o from public.orders where id=l.order_id;
    if exists(select from public.mes_order_cancellations c where c.order_id=o.id) then raise exception '% : 취소된 발주서입니다.', o.order_no; end if;
    if o.shipment_status='shipped' then raise exception '% : 이미 출고완료된 발주서입니다.', o.order_no; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '% %번 : 도금인지 도장인지 고르세요.', o.order_no, l.line_no; end if;
    if coalesce(trim(v->>'vendor'),'')='' then raise exception '% %번 : 업체를 고르세요.', o.order_no, l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' then raise exception '% %번 : 수량을 확인하세요.', o.order_no, l.line_no; end if;
    after_p := coalesce((v->>'after_plate')::boolean,false) and v->>'kind'='paint';
    away := coalesce((select sum(public.mes_finish_left(s.id)) from public.mes_finish_shipments s where s.line_id=l.id and s.cancelled_at is null),0);
    if away + q > l.order_qty then
      raise exception '% %번 % : 주문 %개 중 이미 %개가 나가 있어 %개를 더 보낼 수 없습니다.', o.order_no, l.line_no, l.item_name, trim_scale(l.order_qty::numeric), trim_scale(away), trim_scale(q);
    end if;
    room := (case when after_p then least(l.order_qty::numeric, public.mes_finish_good(l.id,'plate')) else l.order_qty::numeric end) - public.mes_finish_settled(l.id, v->>'kind');
    if q > room then
      raise exception '% %번 % : 지금 보낼 수 있는 수량은 %개입니다. 새로고침 후 다시 하세요.', o.order_no, l.line_no, l.item_name, trim_scale(greatest(room,0));
    end if;
    insert into public.mes_finish_shipments(line_id, kind, vendor, qty, sent_on, note, created_by, after_plate)
      values(l.id, v->>'kind', trim(v->>'vendor'), q, p_sent_on, coalesce(trim(p_note),''), actor, after_p);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고. p_items = [{"shipment_id","qty","bad","lost"}]. qty = 정상 수량. bad·lost는 없으면 0
create or replace function public.receive_mes_finish(p_items jsonb, p_received_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  s public.mes_finish_shipments;
  q numeric;
  b numeric;
  x numeric;
  rest numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 입고할 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '입고할 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_received_on is null or p_received_on > current_date+1 then raise exception '받은 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'shipment_id' loop
    select * into s from public.mes_finish_shipments where id=(v->>'shipment_id')::uuid for update;
    if not found or s.cancelled_at is not null then raise exception '보낸 기록이 없습니다. 새로고침 후 다시 하세요.'; end if;
    if p_received_on < s.sent_on then raise exception '받은 날이 보낸 날(%)보다 빠릅니다.', s.sent_on; end if;
    q := (v->>'qty')::numeric;
    b := coalesce((v->>'bad')::numeric,0);
    x := coalesce((v->>'lost')::numeric,0);
    rest := public.mes_finish_left(s.id);
    if q is null or 'NaN'::numeric in (q,b,x) or q<0 or b<0 or x<0 or q+b+x<=0 then raise exception '받은 수량을 확인하세요.'; end if;
    if q+b+x > rest then raise exception '남은 수량(%)보다 많이 입고할 수 없습니다.', trim_scale(rest); end if;
    insert into public.mes_finish_receipts(shipment_id, qty, bad, lost, received_on, note, created_by)
      values(s.id, q, b, x, p_received_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고 취소(진행중으로 되돌림)
create or replace function public.cancel_mes_finish_receipts(p_receipt_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x record;
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '입고를 취소할 권한이 없습니다.'; end if;
  if p_receipt_ids is null or cardinality(p_receipt_ids) not between 1 and 200 then raise exception '취소할 입고를 선택하세요.'; end if;
  perform 1 from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) order by l.id for update;
  update public.mes_finish_receipts set cancelled_at=now(), cancelled_by=actor where id = any(p_receipt_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  -- 입고한 뒤 다시 보낸 품목이면, 되돌렸을 때 나가 있는 수량이 주문 수량을 넘을 수 있다
  for x in select l.id, l.item_name, l.order_qty,
      (select coalesce(sum(public.mes_finish_left(s2.id)),0) from public.mes_finish_shipments s2 where s2.line_id=l.id and s2.cancelled_at is null) as away
    from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) loop
    if x.away > x.order_qty then raise exception '% : 다시 보낸 기록이 있어 입고를 취소할 수 없습니다. 다시 보낸 것을 먼저 취소하세요.', x.item_name; end if;
  end loop;
  -- 불량·분실로 되살아난 수량을 이미 다시 보냈거나 "안 보내도 됨"으로 뺐으면 그것부터 되돌려야 한다
  for x in select distinct l.id, l.item_name from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id join public.order_lines l on l.id=s.line_id
    where r.id = any(p_receipt_ids) and r.bad+r.lost > 0 and public.mes_finish_settled(l.id, s.kind) > l.order_qty loop
    raise exception '% : 불량·분실 수량을 이미 다시 보냈거나 뺐습니다. 그것을 먼저 되돌리세요.', x.item_name;
  end loop;
  -- 도금이 끝나 도장까지 보낸 수량의 도금 입고는 취소할 수 없다
  for x in select distinct l.id, l.item_name from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id join public.order_lines l on l.id=s.line_id
    where r.id = any(p_receipt_ids) and s.kind='plate'
      and exists(select from public.mes_finish_shipments p where p.line_id=l.id and p.kind='paint' and p.after_plate and p.cancelled_at is null)
      and public.mes_finish_settled(l.id,'paint') > public.mes_finish_good(l.id,'plate') loop
    raise exception '% : 이미 도장을 보내 도금 입고를 취소할 수 없습니다. 도장 보내기를 먼저 취소하세요.', x.item_name;
  end loop;
  return n;
end;
$$;

-- 안 보내도 됨. p_items = [{"line_id","kind","qty"}]
create or replace function public.skip_mes_finish(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  q numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 바꿀 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 500 then raise exception '품목을 선택하세요(한 번에 500개까지).'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update;
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '%번 : 도금인지 도장인지 고르세요.', l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' or q > l.order_qty - public.mes_finish_settled(l.id, v->>'kind') then
      raise exception '%번 % : 수량이 바뀌었습니다. 새로고침 후 다시 하세요.', l.line_no, l.item_name;
    end if;
    insert into public.mes_finish_skips(line_id, kind, qty, created_by) values(l.id, v->>'kind', q, actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- "안 보내도 됨" 되돌리기
create or replace function public.unskip_mes_finish(p_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 바꿀 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 500 then raise exception '되돌릴 품목을 선택하세요.'; end if;
  update public.mes_finish_skips set cancelled_at=now(), cancelled_by=actor where id = any(p_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 화면용 전체 목록. sent.qty는 해결된 수량(불량·분실은 빼고 안 보내도 됨은 더함), shipments.got은 끝난 수량(정상+불량+분실)
create or replace function public.list_mes_finish(p_days integer default 90) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  since date := current_date - least(greatest(coalesce(p_days,90),1),3650);
  result jsonb;
begin
  if not exists(select from public.profiles where user_id=auth.uid()) then raise exception '후처리 목록을 볼 권한이 없습니다.'; end if;
  with r as (
    select x.shipment_id, sum(x.qty) as good, sum(x.bad) as bad, sum(x.lost) as lost, max(x.received_on) as last_on
    from public.mes_finish_receipts x where x.cancelled_at is null group by x.shipment_id
  ), s as (
    select x.*, coalesce(r.good,0) as good, coalesce(r.bad,0) as bad, coalesce(r.lost,0) as lost,
      coalesce(r.good+r.bad+r.lost,0) as got, r.last_on
    from public.mes_finish_shipments x left join r on r.shipment_id=x.id where x.cancelled_at is null
  ), k as (
    select x.id, x.line_id, x.kind, x.qty, x.created_by, x.created_at from public.mes_finish_skips x where x.cancelled_at is null
  ), t as (
    select u.line_id, u.kind, sum(u.net) as qty, sum(u.gross) as gross, sum(u.good) as good, sum(u.bad) as bad, sum(u.lost) as lost
    from (select s.line_id, s.kind, s.qty-s.bad-s.lost as net, s.qty as gross, s.good, s.bad, s.lost from s
          union all select k.line_id, k.kind, k.qty, 0, 0, 0, 0 from k) u
    group by u.line_id, u.kind
  )
  select jsonb_build_object(
    'can_manage', public.can_manage_finish(),
    'kinds', (select coalesce(jsonb_object_agg(fk.line_id, fk.kind),'{}'::jsonb) from public.mes_finish_kinds fk),
    'sent', (select coalesce(jsonb_agg(jsonb_build_object('line_id',t.line_id,'kind',t.kind,'qty',t.qty,'gross',t.gross,'good',t.good,'bad',t.bad,'lost',t.lost)),'[]'::jsonb) from t),
    'skips', (select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'line_id',k.line_id,'kind',k.kind,'qty',k.qty,'on',(k.created_at at time zone 'Asia/Seoul')::date,'by',coalesce(p.display_name,'')) order by k.created_at desc),'[]'::jsonb)
      from k left join public.profiles p on p.user_id=k.created_by),
    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'kind',s.kind,'vendor',s.vendor,'qty',s.qty,'got',s.got,'good',s.good,'bad',s.bad,'lost',s.lost,
        'sent_on',s.sent_on,'last_on',s.last_on,'note',s.note,'by',coalesce(p.display_name,''),
        'receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'qty',x.qty,'bad',x.bad,'lost',x.lost,'received_on',x.received_on,'note',x.note,'by',coalesce(p2.display_name,'')) order by x.received_on, x.created_at),'[]'::jsonb)
          from public.mes_finish_receipts x left join public.profiles p2 on p2.user_id=x.created_by where x.shipment_id=s.id and x.cancelled_at is null)
      ) order by s.sent_on, s.created_at, s.id),'[]'::jsonb)
      from s left join public.profiles p on p.user_id=s.created_by where s.got < s.qty or s.last_on >= since)
  ) into result;
  return result;
end;
$$;

revoke all on function public.mes_finish_left(uuid), public.mes_finish_settled(uuid,text), public.mes_finish_good(uuid,text),
  public.skip_mes_finish(jsonb), public.unskip_mes_finish(uuid[]) from public, anon, authenticated;
grant execute on function public.skip_mes_finish(jsonb), public.unskip_mes_finish(uuid[]) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261227093000_user_accounts.sql =====================
-- 사용자계정 관리(2026-12-27, 시안 docs/mockup/user-accounts.html A)
--  1) 직원마다 권한을 켜고 끔(profiles.perms). 새 계정은 role = 'staff'이고 켜 준 권한만 된다.
--  2) 기존 계정(perms가 비어 있음)은 지금 직책(admin/sales/production/worker + 출하 담당)대로 그대로 된다.
--  3) 관리자가 화면에서 계정 만들기·권한 바꾸기·비밀번호 새로 정하기·사용 중지. 바뀐 기록을 남긴다.
--  이카운트 전송 함수와 공정 설정은 관리자 전용 그대로 둔다(건드리지 않음). 두 번 실행해도 안전하다.

alter table public.profiles add column if not exists perms text[];
alter table public.profiles add column if not exists dept text;
alter table public.profiles add column if not exists active boolean not null default true;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role = any (array['admin','sales','production','worker','staff']));
alter table public.profiles drop constraint if exists profiles_staff_perms_check;
alter table public.profiles add constraint profiles_staff_perms_check check (role <> 'staff' or perms is not null);

create table if not exists public.mes_account_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('create','edit','password','stop','start')),
  detail jsonb not null default '[]'::jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists mes_account_changes_user_idx on public.mes_account_changes(user_id, changed_at desc);
alter table public.mes_account_changes enable row level security;
revoke all on public.mes_account_changes from public, anon, authenticated;

-- 권한 이름 전체(src/perms.ts와 같아야 함)
create or replace function public.mes_perm_codes() returns text[]
    language sql immutable
    set search_path to ''
    as $$ select array[
  'order.view','order.price','order.create','order.edit','order.instruct',
  'work.view','work.done','work.print',
  'dispatch.view','dispatch.request','dispatch.handle','dispatch.invoice','dispatch.stats',
  'finish.view','finish.move',
  'purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats',
  'stock.view','stock.move','stock.items',
  'dash.view','cal.view','admin.delete'] $$;

-- 예전 직책 계정의 권한(perms가 비어 있을 때)
create or replace function public.mes_role_perms(p_role text, p_handler boolean) returns text[]
    language sql immutable
    set search_path to ''
    as $$
  select case p_role
    when 'admin' then public.mes_perm_codes()
    when 'sales' then array['order.view','order.price','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.request','dispatch.invoice','dispatch.stats','finish.view','purchase.view','purchase.request','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'production' then array['order.view','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.invoice','dispatch.stats','finish.view','finish.move','purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'worker' then array['order.view','work.view','work.print','dispatch.view','dispatch.invoice','finish.view','dash.view','cal.view']
    else '{}'::text[] end
  || case when p_handler and p_role in ('sales','production','worker') then array['work.done','dispatch.handle','finish.move'] else '{}'::text[] end
$$;

create or replace function public.has_mes_perm(p_perm text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select exists(
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.active
      and (p.role = 'admin' or p_perm = any(coalesce(p.perms,
        public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))))))
$$;

-- 지금 있는 공용 검사 함수를 새 권한으로 연결(사용 중지된 계정은 모두 막힘)
create or replace function public.is_admin() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'admin' and active) $$;
create or replace function public.can_read() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and active) $$;
create or replace function public.can_read_prices() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.price') $$;
-- 발주서·작업지시 읽기. 예전 작업자 계정은 지금처럼 안 됨
create or replace function public.can_plan_work() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.view') and not exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'worker' and perms is null) $$;
create or replace function public.can_manage_finish() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('finish.move') $$;
create or replace function public.can_manage_purchase() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('purchase.order') $$;
create or replace function public.can_handle_dispatch() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.handle') $$;
create or replace function public.can_note_dispatch() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.handle') or public.has_mes_perm('dispatch.request') $$;
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select 1 from public.profiles where user_id = (select auth.uid()) and active and (role in ('admin','production') or (role = 'worker' and stage = s))) $$;

-- 주문서 입력(단가를 적는 화면): 발주서 등록 + 금액 보기
create or replace function public.can_sales_order() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('order.create') and public.has_mes_perm('order.price') $$;
-- 도면·사진 올리기·지우기: 발주서 등록이나 수정. 예전 생산관리 계정은 지금처럼 안 됨
create or replace function public.can_attach_order() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')) and not exists(select 1 from public.profiles where user_id = (select auth.uid()) and role = 'production' and perms is null) $$;

-- 함수 안의 권한 검사 줄만 바꾼다. 바꿀 줄이 없으면 멈춘다(전체 취소).
do $mig$
declare
  m record; v_oid oid; v_def text; v_new text; v_n integer;
  c_plan constant text := 'public\.can_plan_work\(\)';
  c_buy constant text := 'public\.can_manage_purchase\(\)';
  c_ship constant text := 'v_role IS NULL OR v_role NOT IN \(''admin'',''sales''\)';
  c_role constant text := 'not exists\s*\(select( 1)? from public\.profiles where user_id\s*=\s*(auth\.uid\(\)|actor) and role in \(''admin'',\s*''sales''\)\)';
  c_ready constant text := '\(public\.is_admin\(\) or exists\(select 1 from public\.dispatch_handlers h where h\.user_id = actor\)\)';
begin
  for m in select * from (values
    ('cancel_mes_orders', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('restore_mes_orders', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('edit_mes_order', c_plan, 'public.has_mes_perm(''order.edit'')'),
    ('set_mes_orders_draft', c_plan, '(public.has_mes_perm(''order.edit'') or public.has_mes_perm(''order.create''))'),
    ('import_ecount_sales_order', c_plan, 'public.has_mes_perm(''order.create'')'),
    ('instruct_mes_work_order', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('save_mes_work_plan', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('send_mes_orders_to_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('return_mes_orders_to_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('remove_mes_work_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('restore_mes_work_queue', c_plan, 'public.has_mes_perm(''order.instruct'')'),
    ('create_mes_purchase_requests', c_plan, 'public.has_mes_perm(''purchase.request'')'),
    ('create_mes_stock_purchase_requests', c_plan, 'public.has_mes_perm(''purchase.request'')'),
    ('record_mes_stock_move', c_plan, 'public.has_mes_perm(''stock.move'')'),
    ('skip_mes_stock_cancel_candidate', c_plan, 'public.has_mes_perm(''stock.move'')'),
    ('save_mes_stock_item', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('set_mes_stock_product', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('set_mes_stock_products', c_plan, 'public.has_mes_perm(''stock.items'')'),
    ('save_mes_purchase_vendor', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('delete_mes_purchase_vendor', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('set_mes_purchase_vendor_active', c_buy, 'public.has_mes_perm(''purchase.vendor'')'),
    ('admin_delete_mes_orders', 'public\.is_admin\(\)', 'public.has_mes_perm(''admin.delete'')'),
    ('admin_delete_dispatch_requests', 'public\.is_admin\(\)', 'public.has_mes_perm(''admin.delete'')'),
    ('add_to_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('create_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('bulk_set_order_shipment_status', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('manage_dispatch_request', c_ship, 'NOT public.has_mes_perm(''dispatch.request'')'),
    ('manage_dispatch_request', 'v_role IS DISTINCT FROM ''admin''', 'NOT public.has_mes_perm(''admin.delete'')'),
    ('process_dispatch_request', 'v_role IS DISTINCT FROM ''admin'' AND NOT EXISTS\s*\(SELECT 1 FROM public\.dispatch_handlers WHERE user_id=v_uid\)', 'NOT public.has_mes_perm(''dispatch.handle'')'),
    ('edit_mes_dispatch_request', c_role, 'not public.has_mes_perm(''dispatch.request'')'),
    ('set_mes_line_ready', c_ready, 'public.has_mes_perm(''work.done'')'),
    ('set_mes_lines_ready', c_ready, 'public.has_mes_perm(''work.done'')'),
    ('request_mes_project', c_role, 'not public.can_sales_order()'),
    ('get_mes_project_request', c_role, 'not public.can_sales_order()'),
    ('save_mes_sales_order', c_role, 'not public.can_sales_order()'),
    ('request_mes_order_deletion', c_role, 'not public.can_sales_order()')
  ) as t(fn, old, new) loop
    select count(*), min(p.oid::bigint)::oid into v_n, v_oid from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = m.fn;
    if v_n <> 1 then raise exception '권한을 바꿀 함수가 1개가 아닙니다: % (%개)', m.fn, v_n; end if;
    v_def := pg_catalog.pg_get_functiondef(v_oid);
    if pg_catalog.regexp_replace(v_def, m.old, '', 'g') = v_def then
      if position(m.new in v_def) > 0 then continue; end if; -- 이미 바뀜
      raise exception '권한 검사 줄을 찾지 못했습니다: %', m.fn;
    end if;
    v_new := pg_catalog.regexp_replace(v_def, m.old, m.new, 'g');
    execute v_new;
  end loop;
end
$mig$;

-- 표 읽기·쓰기 규칙
drop policy if exists line_prices_sales_insert on public.line_prices;
create policy line_prices_sales_insert on public.line_prices for insert to authenticated
  with check (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')));
drop policy if exists line_prices_sales_update on public.line_prices;
create policy line_prices_sales_update on public.line_prices for update to authenticated
  using (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')))
  with check (public.has_mes_perm('order.price') and (public.has_mes_perm('order.create') or public.has_mes_perm('order.edit')));
drop policy if exists sales_read on public.mes_sales_orders;
create policy sales_read on public.mes_sales_orders for select to authenticated using (public.has_mes_perm('order.view') and public.has_mes_perm('order.price'));
drop policy if exists master_read on public.ecount_order_master;
create policy master_read on public.ecount_order_master for select to authenticated using (public.can_sales_order());
drop policy if exists mes_order_delete_read on public.mes_order_delete_requests;
create policy mes_order_delete_read on public.mes_order_delete_requests for select to authenticated using (public.can_sales_order());
drop policy if exists mes_production_approval_read on public.mes_production_approvals;
create policy mes_production_approval_read on public.mes_production_approvals for select to authenticated using (public.has_mes_perm('order.view') and public.has_mes_perm('order.price'));
drop policy if exists "mes attachments insert" on public.order_attachments;
create policy "mes attachments insert" on public.order_attachments for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and public.can_attach_order());
drop policy if exists "mes attachments delete" on public.order_attachments;
create policy "mes attachments delete" on public.order_attachments for delete to authenticated
  using (public.can_attach_order());
drop policy if exists "mes attachment objects insert" on storage.objects;
create policy "mes attachment objects insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'mes-attachments' and public.can_attach_order());
drop policy if exists "mes attachment objects delete" on storage.objects;
create policy "mes attachment objects delete" on storage.objects for delete to authenticated
  using (bucket_id = 'mes-attachments' and public.can_attach_order()
    and exists(select 1 from public.order_attachments a where a.storage_path = objects.name and a.order_id::text = split_part(objects.name, '/', 1)));

-- 계정 관리(관리자만)
create or replace function public.list_mes_accounts() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 볼 권한이 없습니다(관리자만).'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'name', p.display_name, 'role', p.role, 'dept', p.dept, 'active', p.active, 'login', u.email,
      'custom', p.perms is not null, 'last_sign_in_at', u.last_sign_in_at, 'created_at', p.created_at,
      'perms', case when p.role = 'admin' then public.mes_perm_codes() else coalesce(p.perms, public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))) end)
      order by (p.role <> 'admin'), p.created_at, p.display_name)
    from public.profiles p join auth.users u on u.id = p.user_id), '[]'::jsonb);
end $$;

create or replace function public.list_mes_account_changes(p_user uuid) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정 기록을 볼 권한이 없습니다(관리자만).'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'detail', c.detail, 'at', c.changed_at, 'by', b.display_name) order by c.changed_at desc)
    from (select * from public.mes_account_changes where user_id = p_user order by changed_at desc limit 50) c
    left join public.profiles b on b.user_id = c.changed_by), '[]'::jsonb);
end $$;

create or replace function public.create_mes_account(p_login text, p_password text, p_name text, p_dept text, p_perms text[]) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  v_id uuid := gen_random_uuid(); v_login text := lower(btrim(coalesce(p_login, ''))); v_name text := btrim(coalesce(p_name, '')); v_email text;
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 만들 권한이 없습니다(관리자만).'; end if;
  if v_name = '' or length(v_name) > 40 then raise exception '이름을 1~40자로 적어 주세요.'; end if;
  if v_login ~ '^[a-z0-9][a-z0-9._-]{1,30}$' then v_email := v_login || '@mes.local';
  elsif v_login ~ '^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then v_email := v_login;
  else raise exception '로그인 아이디는 영어 소문자·숫자 2자 이상으로 적어 주세요.'; end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then raise exception '비밀번호는 8자 이상으로 정해 주세요.'; end if;
  if p_perms is null or not p_perms <@ public.mes_perm_codes() then raise exception '알 수 없는 권한이 들어 있습니다.'; end if;
  if exists(select 1 from auth.users where lower(email) = v_email) then raise exception '이미 있는 로그인 아이디입니다: %', v_login; end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, 'email', jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), now(), now(), now());
  insert into public.profiles(user_id, display_name, role, dept, perms) values (v_id, v_name, 'staff', nullif(btrim(coalesce(p_dept, '')), ''), (select coalesce(array_agg(distinct x), '{}') from unnest(p_perms) x));
  insert into public.mes_account_changes(user_id, kind, detail, changed_by) values (v_id, 'create', '[]', auth.uid());
  return v_id;
end $$;

-- 이름·부서·권한 바꾸기. 예전 직책 계정도 저장하면 권한을 하나씩 켜는 계정(staff)으로 바뀐다. 관리자 계정은 이름만.
create or replace function public.save_mes_account(p_user uuid, p_name text, p_dept text, p_perms text[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r public.profiles%rowtype; v_name text := btrim(coalesce(p_name, '')); v_dept text := nullif(btrim(coalesce(p_dept, '')), ''); v_old text[]; v_new text[]; v_log jsonb := '[]';
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 바꿀 권한이 없습니다(관리자만).'; end if;
  if v_name = '' or length(v_name) > 40 then raise exception '이름을 1~40자로 적어 주세요.'; end if;
  if p_perms is null or not p_perms <@ public.mes_perm_codes() then raise exception '알 수 없는 권한이 들어 있습니다.'; end if;
  select * into r from public.profiles where user_id = p_user for update;
  if not found then raise exception '계정을 찾을 수 없습니다.'; end if;
  if r.display_name is distinct from v_name then v_log := v_log || jsonb_build_object('field', '이름', 'from', r.display_name, 'to', v_name); end if;
  if r.role = 'admin' then
    update public.profiles set display_name = v_name where user_id = p_user;
  else
    v_old := coalesce(r.perms, public.mes_role_perms(r.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p_user)));
    select coalesce(array_agg(distinct x), '{}') into v_new from unnest(p_perms) x;
    if r.dept is distinct from v_dept then v_log := v_log || jsonb_build_object('field', '부서', 'from', r.dept, 'to', v_dept); end if;
    v_log := v_log || coalesce((select jsonb_agg(jsonb_build_object('perm', x, 'on', x = any(v_new)) order by array_position(public.mes_perm_codes(), x))
      from unnest(public.mes_perm_codes()) x where (x = any(v_new)) is distinct from (x = any(v_old))), '[]'::jsonb);
    update public.profiles set display_name = v_name, dept = v_dept, role = 'staff', perms = v_new where user_id = p_user;
  end if;
  if jsonb_array_length(v_log) > 0 then insert into public.mes_account_changes(user_id, kind, detail, changed_by) values (p_user, 'edit', v_log, auth.uid()); end if;
  return v_log;
end $$;

create or replace function public.set_mes_account_password(p_user uuid, p_password text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception '비밀번호를 바꿀 권한이 없습니다(관리자만).'; end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then raise exception '비밀번호는 8자 이상으로 정해 주세요.'; end if;
  if not exists(select 1 from public.profiles where user_id = p_user) then raise exception '계정을 찾을 수 없습니다.'; end if;
  if p_user <> auth.uid() and exists(select 1 from public.profiles where user_id = p_user and role = 'admin') then raise exception '다른 관리자의 비밀번호는 바꿀 수 없습니다.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now() where id = p_user;
  if p_user <> auth.uid() then delete from auth.sessions where user_id = p_user; end if;
  insert into public.mes_account_changes(user_id, kind, changed_by) values (p_user, 'password', auth.uid());
end $$;

-- 사용 중지: 로그인 막기 + 지금 접속도 끊기. 기록은 남긴다. 관리자 계정은 중지할 수 없다.
create or replace function public.set_mes_accounts_active(p_users uuid[], p_active boolean) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare v_ids uuid[];
begin
  if auth.uid() is null or not public.is_admin() then raise exception '계정을 바꿀 권한이 없습니다(관리자만).'; end if;
  if p_active is null or coalesce(cardinality(p_users), 0) not between 1 and 200 then raise exception '계정을 골라 주세요.'; end if;
  if exists(select 1 from public.profiles where user_id = any(p_users) and role = 'admin') then raise exception '관리자 계정은 사용 중지할 수 없습니다.'; end if;
  with u as (update public.profiles set active = p_active where user_id = any(p_users) and active is distinct from p_active returning user_id)
    select coalesce(array_agg(user_id), '{}') into v_ids from u;
  update auth.users set banned_until = case when p_active then null else '2999-12-31'::timestamptz end, updated_at = now() where id = any(v_ids);
  if not p_active then delete from auth.sessions where user_id = any(v_ids); end if;
  insert into public.mes_account_changes(user_id, kind, changed_by) select x, case when p_active then 'start' else 'stop' end, auth.uid() from unnest(v_ids) x;
  return cardinality(v_ids);
end $$;

revoke all on function public.mes_perm_codes(), public.mes_role_perms(text, boolean), public.has_mes_perm(text), public.can_sales_order(), public.can_attach_order(), public.list_mes_accounts(), public.list_mes_account_changes(uuid),
  public.create_mes_account(text, text, text, text, text[]), public.save_mes_account(uuid, text, text, text[]), public.set_mes_account_password(uuid, text), public.set_mes_accounts_active(uuid[], boolean) from public, anon;
grant execute on function public.mes_perm_codes(), public.mes_role_perms(text, boolean), public.has_mes_perm(text), public.can_sales_order(), public.can_attach_order(), public.list_mes_accounts(), public.list_mes_account_changes(uuid),
  public.create_mes_account(text, text, text, text, text[]), public.save_mes_account(uuid, text, text, text[]), public.set_mes_account_password(uuid, text), public.set_mes_accounts_active(uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261227150000_order_manager.sql =====================
-- 담당자별로 보기(2026-12-27, 시안 docs/mockup/my-orders.html B)
-- 작업지시 전·취소 발주서 목록에 당사 담당자(header.ourContact)를 같이 내려준다. 읽기 함수 두 개에 값 하나만 더한다.
-- 권한 줄은 건드리지 않는다. 바꿀 줄을 못 찾으면 전체 취소. 두 번 실행해도 안전하다.
do $do$
declare f text; src text; old_line constant text := '''customer'', coalesce(s.header->>''customer'',''''),';
begin
  foreach f in array array['public.list_mes_unissued_orders()','public.list_mes_work_queue()'] loop
    src := pg_get_functiondef(f::regprocedure);
    if position('''our_contact''' in src) > 0 then continue; end if;
    if (length(src) - length(replace(src, old_line, ''))) / length(old_line) <> 1 then
      raise exception '% 에서 바꿀 줄을 찾지 못했습니다.', f;
    end if;
    execute replace(src, old_line, old_line || ' ''our_contact'', coalesce(s.header->>''ourContact'',''''),');
  end loop;
end $do$;

-- ===================== 20261227180000_purchase_outsource.sql =====================
-- 제작외주를 구매요청으로(2026-12-27, 시안 docs/mockup/outsource.html A)
-- 구매요청에 구분(buy 구매 / make 제작외주)과 맡길 업체를 더한다. 이미 있는 요청은 모두 '구매'로 남는다.
-- 제작외주는 재고 품목을 미리 잡지 않는다. 구매발주서·입고는 지금 함수 그대로 쓴다. 이카운트로는 보내지 않는다.
-- 20261227093000_user_accounts 뒤에 적용한다. 두 번 실행해도 안전하다.
alter table public.mes_purchase_requests add column if not exists kind text not null default 'buy';
alter table public.mes_purchase_requests add column if not exists make_vendor text not null default '';
alter table public.mes_purchase_requests drop constraint if exists mes_purchase_requests_kind_check;
alter table public.mes_purchase_requests add constraint mes_purchase_requests_kind_check check (kind in ('buy','make') and length(make_vendor) <= 100);

-- 목록: 구분·맡길 업체 추가
create or replace function public.list_mes_purchase_requests(p_order_id uuid default null) returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'order_id', r.order_id, 'line_id', r.line_id, 'order_no', coalesce(o.order_no, r.order_no), 'line_no', r.line_no,
      'customer', coalesce(o.customer, ''), 'project', coalesce(o.project, ''), 'site_address', coalesce(o.site_address, ''),
      'item_code', r.item_code, 'item_name', r.item_name, 'spec', r.spec, 'unit', r.unit,
      'qty', r.qty, 'received_qty', r.received_qty, 'need_date', r.need_date, 'memo', r.memo, 'status', r.status,
      'stock_item_id', r.stock_item_id, 'kind', r.kind, 'make_vendor', r.make_vendor, 'unit_price', r.unit_price,
      'po_id', r.po_id, 'po_no', po.po_no, 'vendor_id', r.vendor_id, 'vendor_name', coalesce(po.vendor_name, v.name),
      'last_vendor_id', lv.vendor_id,
      'requested_at', r.requested_at, 'requested_by', r.requested_by, 'requester', coalesce(p1.display_name, ''),
      'ordered_at', r.ordered_at, 'orderer', coalesce(p2.display_name, ''),
      'received_at', r.received_at, 'receiver', coalesce(p3.display_name, ''),
      'cancelled_at', r.cancelled_at)
      order by r.requested_at desc), '[]'::jsonb)
    from public.mes_purchase_requests r
    left join public.orders o on o.id = r.order_id
    left join public.mes_purchase_orders po on po.id = r.po_id
    left join public.mes_purchase_vendors v on v.id = r.vendor_id
    left join lateral (
      select x.vendor_id from public.mes_purchase_requests x
       where x.vendor_id is not null and x.id <> r.id
         and (case when coalesce(nullif(btrim(r.item_code),''),'00073') <> '00073' then upper(x.item_code) = upper(r.item_code)
                   else lower(btrim(x.item_name)) = lower(btrim(r.item_name)) and lower(btrim(x.spec)) = lower(btrim(r.spec)) end)
       order by x.ordered_at desc nulls last limit 1) lv on true
    left join public.profiles p1 on p1.user_id = r.requested_by
    left join public.profiles p2 on p2.user_id = r.ordered_by
    left join public.profiles p3 on p3.user_id = r.received_by
   where auth.uid() is not null and (p_order_id is null or r.order_id = p_order_id)
$$;

-- 요청 올리기: 품목마다 kind·make_vendor(없으면 구매)
create or replace function public.create_mes_purchase_requests(p_order_id uuid, p_items jsonb, p_memo text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  o public.orders; l public.order_lines; v_lines jsonb; x jsonb; v_qty numeric; v_need date; v_code text; v_kind text; v_maker text; n integer := 0;
begin
  if actor is null or not public.has_mes_perm('purchase.request') then raise exception '구매요청할 권한이 없습니다.'; end if;
  select * into o from public.orders where id = p_order_id;
  if not found then raise exception '발주서가 없습니다.'; end if;
  if exists(select from public.mes_order_cancellations where order_id = p_order_id) then raise exception '취소된 발주서는 구매요청할 수 없습니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '구매요청할 품목을 고르세요.'; end if;
  if length(coalesce(p_memo,'')) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  select s.lines into v_lines from public.mes_production_approvals a join public.mes_sales_orders s on s.id = a.sales_order_id where a.production_order_id = p_order_id;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into l from public.order_lines where id = nullif(x->>'line_id','')::uuid and order_id = p_order_id;
    if not found then raise exception '이 발주서의 품목이 아닙니다.'; end if;
    v_qty := nullif(x->>'qty','')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%번 품목: 요청 수량을 확인하세요.', l.line_no; end if;
    v_need := nullif(x->>'need_date','')::date;
    v_code := nullif(btrim(coalesce(v_lines->(l.line_no-1)->>'code','')),'');
    v_kind := coalesce(nullif(x->>'kind',''), 'buy');
    if v_kind not in ('buy','make') then raise exception '구매인지 제작외주인지 고르세요.'; end if;
    v_maker := case when v_kind = 'make' then btrim(coalesce(x->>'make_vendor','')) else '' end;
    if length(v_maker) > 100 then raise exception '맡길 업체는 100자까지입니다.'; end if;
    insert into public.mes_purchase_requests(order_id, line_id, order_no, line_no, item_code, item_name, spec, unit, qty, need_date, memo, stock_item_id, requested_by, kind, make_vendor)
    values (p_order_id, l.id, coalesce(o.order_no,''), l.line_no, v_code, l.item_name, coalesce(l.spec,''), coalesce(l.order_unit,''), v_qty, v_need,
            btrim(coalesce(p_memo,'')), case when v_kind = 'make' then null else public.mes_stock_match(v_code, l.item_name, l.spec, l.order_unit) end, actor, v_kind, v_maker);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 고치기: 구분·맡길 업체 추가(입고됨은 그대로 메모만)
create or replace function public.update_mes_purchase_requests(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x jsonb;
  r public.mes_purchase_requests;
  v_name text; v_spec text; v_unit text; v_qty numeric; v_need date; v_memo text; v_kind text; v_maker text;
  n integer := 0;
begin
  if actor is null then raise exception '로그인이 필요합니다.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception '고칠 구매요청이 없습니다.'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception '한 번에 너무 많습니다.'; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into r from public.mes_purchase_requests where id = nullif(x->>'id','')::uuid for update;
    if not found then raise exception '구매요청이 없습니다(이미 지워졌을 수 있습니다).'; end if;
    v_name := btrim(coalesce(x->>'item_name', r.item_name));
    v_spec := btrim(coalesce(x->>'spec', r.spec));
    v_unit := btrim(coalesce(x->>'unit', r.unit));
    v_qty := coalesce(nullif(x->>'qty','')::numeric, r.qty);
    v_need := case when x ? 'need_date' then nullif(x->>'need_date','')::date else r.need_date end;
    v_memo := btrim(coalesce(x->>'memo', r.memo));
    v_kind := coalesce(nullif(x->>'kind',''), r.kind);
    if v_kind not in ('buy','make') then raise exception '구매인지 제작외주인지 고르세요.'; end if;
    v_maker := case when v_kind = 'make' then btrim(coalesce(x->>'make_vendor', r.make_vendor)) else '' end;
    if length(v_maker) > 100 then raise exception '맡길 업체는 100자까지입니다.'; end if;
    if r.status = 'requested' then
      if not (public.can_manage_purchase() or r.requested_by = actor) then raise exception '%: 요청한 사람이나 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name = '' then raise exception '품목명을 넣으세요.'; end if;
      if not (v_qty > 0) then raise exception '%: 수량은 0보다 커야 합니다.', v_name; end if;
    elsif r.status = 'ordered' then
      if not public.can_manage_purchase() then raise exception '%: 주문한 요청은 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty then
        raise exception '%: 주문함 상태는 구매처에 이미 보내서 필요일·메모·구분만 고칠 수 있습니다.', r.item_name; end if;
    elsif r.status = 'received' then
      if not public.can_manage_purchase() then raise exception '%: 관리자·생산관리만 고칠 수 있습니다.', r.item_name; end if;
      if v_name <> r.item_name or v_spec <> r.spec or v_unit <> r.unit or v_qty <> r.qty or v_need is distinct from r.need_date or v_kind <> r.kind or v_maker <> r.make_vendor then
        raise exception '%: 입고됨 상태는 메모만 고칠 수 있습니다.', r.item_name; end if;
    else
      raise exception '%: 취소된 요청은 고칠 수 없습니다.', r.item_name;
    end if;
    update public.mes_purchase_requests set item_name = v_name, spec = v_spec, unit = v_unit, qty = v_qty, need_date = v_need, memo = v_memo, kind = v_kind, make_vendor = v_maker,
        -- 구분을 바꾸면 입고할 재고 품목도 맞춘다(이미 입고한 것은 되돌리기에 쓰므로 그대로)
        stock_item_id = case when v_kind = r.kind or r.received_qty > 0 then r.stock_item_id
                             when v_kind = 'make' then null
                             else public.mes_stock_match(r.item_code, v_name, v_spec, v_unit) end
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.list_mes_purchase_requests(uuid), public.create_mes_purchase_requests(uuid, jsonb, text), public.update_mes_purchase_requests(jsonb) from public, anon;
grant execute on function public.list_mes_purchase_requests(uuid), public.create_mes_purchase_requests(uuid, jsonb, text), public.update_mes_purchase_requests(jsonb) to authenticated;

-- ===================== 20261227210000_sales_handoff.sql =====================
-- 판매 넘기기(2026-12-27, 시안 docs/mockup/sales-handoff.html A)
-- 출고완료된 것을 이카운트 판매입력 [웹자료올리기]에 붙여 넣을 자료로 내보내고, 넘겼는지 기록한다.
-- 이카운트로 보내는 기능은 없다(사람이 붙여 넣는다). 20261227093000_user_accounts 뒤에 적용. 두 번 실행해도 안전하다.
-- 판매 1건 = 출고요청 1건 안의 발주서 1건. 나눠 출고하면 이번에 나간 수량만.

create table if not exists public.mes_sales_handoffs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.dispatch_requests(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (status in ('exported','done')),
  snapshot jsonb not null,               -- 넘길 때 품목별 수량 {line_id: qty}. 뒤에 출고가 바뀌었는지 비교
  export_count integer not null default 0,
  exported_at timestamptz, exported_by uuid,
  done_at timestamptz, done_by uuid,
  unique (request_id, order_id)
);
alter table public.mes_sales_handoffs add column if not exists amount numeric;  -- 넘길 때 공급가액 합계. 뒤에 단가가 바뀌었는지 비교
alter table public.mes_sales_handoffs enable row level security;
revoke all on public.mes_sales_handoffs from public, anon, authenticated;

-- 원래 주문서의 이카운트 전표 번호(일자 "2026/12/24 - 6"의 6). 발주서 등록 PDF에 찍혀 있으면 header.slipNo로 들어오고, 없으면 여기에 적는다
create table if not exists public.mes_sales_slips (
  order_id uuid primary key references public.orders(id) on delete cascade,
  slip_date date not null, slip_no integer not null check (slip_no between 1 and 99999),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.mes_sales_slips enable row level security;
revoke all on public.mes_sales_slips from public, anon, authenticated;

-- 권한 이름에 '판매 넘기기' 추가(src/perms.ts와 같아야 함)
create or replace function public.mes_perm_codes() returns text[]
    language sql immutable
    set search_path to ''
    as $$ select array[
  'order.view','order.price','order.create','order.edit','order.instruct',
  'work.view','work.done','work.print',
  'dispatch.view','dispatch.request','dispatch.handle','dispatch.invoice','dispatch.stats','dispatch.sales',
  'finish.view','finish.move',
  'purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats',
  'stock.view','stock.move','stock.items',
  'dash.view','cal.view','admin.delete'] $$;

create or replace function public.mes_role_perms(p_role text, p_handler boolean) returns text[]
    language sql immutable
    set search_path to ''
    as $$
  select case p_role
    when 'admin' then public.mes_perm_codes()
    when 'sales' then array['order.view','order.price','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.request','dispatch.invoice','dispatch.stats','dispatch.sales','finish.view','purchase.view','purchase.request','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'production' then array['order.view','order.create','order.edit','order.instruct','work.view','work.print','dispatch.view','dispatch.invoice','dispatch.stats','finish.view','finish.move','purchase.view','purchase.request','purchase.order','purchase.vendor','purchase.stats','stock.view','stock.move','stock.items','dash.view','cal.view']
    when 'worker' then array['order.view','work.view','work.print','dispatch.view','dispatch.invoice','finish.view','dash.view','cal.view']
    else '{}'::text[] end
  || case when p_handler and p_role in ('sales','production','worker') then array['work.done','dispatch.handle','finish.move'] else '{}'::text[] end
$$;

-- 금액이 나오므로 발주서 금액 보기 권한도 있어야 한다
create or replace function public.can_handoff_sales() returns boolean
    language sql stable security definer set search_path to ''
    as $$ select public.has_mes_perm('dispatch.sales') and public.has_mes_perm('order.price') $$;

-- 지금 출고완료된 품목별 수량. 출고완료가 아니면 빈 값
create or replace function public.mes_sales_snapshot(p_request uuid, p_order uuid) returns jsonb
    language sql stable security definer set search_path to ''
    as $$
  select coalesce(jsonb_object_agg(i.line_id::text, trim_scale(i.qty)), '{}'::jsonb)
    from public.dispatch_request_items i
    join public.dispatch_requests d on d.id = i.request_id and d.status = 'dispatched'
    join public.order_lines l on l.id = i.line_id and l.order_id = p_order
   where i.request_id = p_request
$$;

-- 지금 단가로 계산한 이번 출고 공급가액
create or replace function public.mes_sales_amount(p_request uuid, p_order uuid) returns numeric
    language sql stable security definer set search_path to ''
    as $$
  select coalesce(sum(round(i.qty * coalesce(p.unit_price,0))), 0) from public.dispatch_request_items i
    join public.order_lines l on l.id = i.line_id and l.order_id = p_order left join public.line_prices p on p.line_id = l.id where i.request_id = p_request
$$;

create or replace function public.list_mes_sales_handoffs() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare v_start date;
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다(발주서 금액 보기도 켜야 합니다).'; end if;
  select nullif(value->>'start','')::date into v_start from public.mes_ui_settings where key = 'sales_handoff';
  return coalesce((
    with sale as (
      select d.id as request_id, l.order_id, d.dispatched_at, d.method, d.parcel_type
        from public.dispatch_requests d
        join public.dispatch_request_items i on i.request_id = d.id
        join public.order_lines l on l.id = i.line_id
       where d.status = 'dispatched'
       group by d.id, l.order_id
    ), numbered as (
      select s.*, row_number() over w as part, count(*) over (partition by s.order_id) as parts
        from sale s window w as (partition by s.order_id order by s.dispatched_at, s.request_id)
    ), pick as (
      select n.request_id, n.order_id, n.dispatched_at, n.method, n.parcel_type, n.part, n.parts from numbered n
       where v_start is null or (n.dispatched_at at time zone 'Asia/Seoul')::date >= v_start
          or exists(select from public.mes_sales_handoffs h where h.request_id = n.request_id and h.order_id = n.order_id)
      union all  -- 넘긴 뒤 출고완료를 되돌렸거나 품목이 빠진 것
      select h.request_id, h.order_id, null, d.method, d.parcel_type, 0, 0
        from public.mes_sales_handoffs h join public.dispatch_requests d on d.id = h.request_id
       where not exists(select from sale s where s.request_id = h.request_id and s.order_id = h.order_id)
    )
    select jsonb_agg(jsonb_build_object(
        'request_id', p.request_id, 'order_id', p.order_id, 'dispatched_at', p.dispatched_at, 'method', p.method, 'parcel_type', p.parcel_type,
        'part', p.part, 'parts', p.parts,
        'order_no', o.order_no, 'customer', o.customer, 'project', o.project, 'our_contact', o.our_contact, 'order_remark', o.order_remark,
        'freight_terms', o.freight_terms, 'site_address', o.site_address,
        'customer_code', coalesce(src.header->>'customerCode',''), 'project_code', coalesce(src.header->>'projectCode',''), 'ecount_no', coalesce(src.header->>'number',''),
        'slip_date', coalesce(sl.slip_date::text, op.slip_date::text, src.header->>'date', ''), 'slip_no', coalesce(sl.slip_no::text, op.slip_no::text, src.header->>'slipNo', ''),
        'status', h.status, 'export_count', coalesce(h.export_count,0), 'exported_at', h.exported_at, 'exporter', coalesce(e.display_name,''),
        'done_at', h.done_at, 'doner', coalesce(f.display_name,''),
        'changed', h.id is not null and (h.snapshot <> public.mes_sales_snapshot(p.request_id, p.order_id) or (h.status = 'done' and h.amount is distinct from public.mes_sales_amount(p.request_id, p.order_id))),
        'snapshot', h.snapshot,
        'lines', coalesce((select jsonb_agg(jsonb_build_object('line_id', l.id, 'line_no', l.line_no, 'code', btrim(coalesce(src.lines->(l.line_no-1)->>'code','')),
              'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'order_qty', l.order_qty, 'note', coalesce(l.item_note,''),
              'qty', coalesce(i.qty, l.order_qty), 'unit_price', lp.unit_price, 'amount', lp.amount) order by l.line_no)
            from public.order_lines l
            left join public.dispatch_request_items i on i.request_id = p.request_id and i.line_id = l.id
            left join public.line_prices lp on lp.line_id = l.id
           where l.order_id = p.order_id and p.part > 0
             -- 이번에 나간 품목 + 운송 방법 표시 품목(대신-착불택배 등)은 그 발주서의 첫 판매에 한 번만
             and (i.line_id is not null or (p.part = 1 and regexp_replace(l.item_name,'\s','','g') ~ '^대신-?(현불|착불)(택배|화물)$'
                  and not exists(select from public.dispatch_request_items i2 join public.dispatch_requests d2 on d2.id = i2.request_id and d2.status = 'dispatched' where i2.line_id = l.id)))
          ), '[]'::jsonb)
      ) order by p.dispatched_at desc nulls first, o.order_no)
      from pick p
      join public.orders o on o.id = p.order_id
      left join public.mes_sales_handoffs h on h.request_id = p.request_id and h.order_id = p.order_id
      left join public.mes_sales_slips sl on sl.order_id = p.order_id
      left join public.profiles e on e.user_id = h.exported_by
      left join public.profiles f on f.user_id = h.done_by
      left join lateral (select s.id, s.header, s.lines from public.mes_production_approvals a join public.mes_sales_orders s on s.id = a.sales_order_id
                          where a.production_order_id = p.order_id limit 1) src on true
      left join public.mes_order_prices op on op.sales_order_id = src.id
  ), '[]'::jsonb);
end;
$$;

-- p_action: export(자료 받음) / done(이카운트에 넣음) / undo(넘김 취소) / accept(출고가 바뀐 것을 이카운트에서도 고침)
create or replace function public.mark_mes_sales_handoffs(p_action text, p_keys jsonb) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare actor uuid := auth.uid(); k record; h public.mes_sales_handoffs; v_no text; v_now jsonb; n integer := 0;
begin
  if actor is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다(발주서 금액 보기도 켜야 합니다).'; end if;
  if p_action is null or p_action not in ('export','done','undo','accept') then raise exception '잘못된 요청입니다.'; end if;
  if jsonb_typeof(p_keys) is distinct from 'array' or jsonb_array_length(p_keys) not between 1 and 500 then raise exception '넘길 출고를 고르세요(한 번에 500건까지).'; end if;
  for k in select distinct (x->>'request_id')::uuid as r, (x->>'order_id')::uuid as o from jsonb_array_elements(p_keys) x order by 1, 2 loop
    perform 1 from public.dispatch_requests where id = k.r for update;
    if not found then raise exception '출고요청을 찾을 수 없습니다. 새로고침하세요.'; end if;
    select order_no into v_no from public.orders where id = k.o;
    v_now := public.mes_sales_snapshot(k.r, k.o);
    select * into h from public.mes_sales_handoffs where request_id = k.r and order_id = k.o for update;
    if p_action in ('export','done') then
      if v_now = '{}'::jsonb then raise exception '%: 출고완료 상태가 아닙니다. 새로고침하세요.', v_no; end if;
      if h.id is not null and h.snapshot <> v_now then raise exception '%: 넘긴 뒤 출고가 바뀌었습니다. 이카운트를 먼저 고치고 [고쳤음]을 누르세요.', v_no; end if;
    elsif h.id is null then raise exception '%: 넘긴 기록이 없습니다. 새로고침하세요.', v_no;
    end if;
    if p_action = 'export' then
      insert into public.mes_sales_handoffs(request_id, order_id, status, snapshot, export_count, exported_at, exported_by) values (k.r, k.o, 'exported', v_now, 1, now(), actor)
      on conflict (request_id, order_id) do update set export_count = public.mes_sales_handoffs.export_count + 1, exported_at = now(), exported_by = actor;
    elsif p_action = 'done' then
      insert into public.mes_sales_handoffs(request_id, order_id, status, snapshot, done_at, done_by, amount) values (k.r, k.o, 'done', v_now, now(), actor, public.mes_sales_amount(k.r, k.o))
      on conflict (request_id, order_id) do update set status = 'done', done_at = now(), done_by = actor, amount = excluded.amount where public.mes_sales_handoffs.status <> 'done';
    elsif p_action = 'undo' then
      if h.export_count > 0 then update public.mes_sales_handoffs set status = 'exported', done_at = null, done_by = null where id = h.id;
      else delete from public.mes_sales_handoffs where id = h.id; end if;
    else
      if v_now = '{}'::jsonb then delete from public.mes_sales_handoffs where id = h.id;  -- 이카운트 판매도 지움 → 다시 출고하면 새로 넘김
      else update public.mes_sales_handoffs set snapshot = v_now, amount = public.mes_sales_amount(k.r, k.o), status = 'done', done_at = now(), done_by = actor where id = h.id; end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 설정: 시작일(이 날부터 출고한 것), 거래유형 코드, 출하창고 코드, 판매담당자(모든 판매에 같은 값)
create or replace function public.save_mes_sales_config(p jsonb) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다.'; end if;
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'start','') !~ '^(\d{4}-\d{2}-\d{2})?$'
     or coalesce(p->>'io_type','') !~ '^[0-9A-Za-z]{0,10}$' or coalesce(p->>'warehouse','') !~ '^[0-9A-Za-z_-]{0,20}$' or length(coalesce(p->>'seller','')) > 30 then raise exception '설정 값을 확인하세요.'; end if;
  perform nullif(p->>'start','')::date;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('sales_handoff', jsonb_build_object('start', coalesce(p->>'start',''), 'io_type', coalesce(p->>'io_type',''), 'warehouse', coalesce(p->>'warehouse',''), 'seller', btrim(coalesce(p->>'seller',''))), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

create or replace function public.save_mes_sales_slip(p_order uuid, p_date date, p_no integer) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_handoff_sales() then raise exception '판매 넘기기 권한이 없습니다.'; end if;
  if p_date is null or p_no is null or p_no not between 1 and 99999 then raise exception '주문서 일자와 전표 번호를 확인하세요.'; end if;
  if not exists(select from public.orders where id = p_order) then raise exception '발주서를 찾을 수 없습니다.'; end if;
  insert into public.mes_sales_slips(order_id, slip_date, slip_no, updated_by) values (p_order, p_date, p_no, auth.uid())
  on conflict (order_id) do update set slip_date = excluded.slip_date, slip_no = excluded.slip_no, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

revoke all on function public.save_mes_sales_slip(uuid, date, integer), public.can_handoff_sales(), public.mes_sales_snapshot(uuid, uuid), public.mes_sales_amount(uuid, uuid), public.list_mes_sales_handoffs(), public.mark_mes_sales_handoffs(text, jsonb), public.save_mes_sales_config(jsonb) from public, anon, authenticated;
grant execute on function public.save_mes_sales_slip(uuid, date, integer), public.can_handoff_sales(), public.list_mes_sales_handoffs(), public.mark_mes_sales_handoffs(text, jsonb), public.save_mes_sales_config(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261227230000_order_price_fill.sql =====================
-- 이미 등록한 발주서에 단가만 넣기(2026-12-27 사용자: 단가를 이카운트에 나중에 넣으면 MES에 어떻게 불러오나)
-- 단가 칸이 있는 이카운트 주문서 PDF를 발주서 등록에 다시 넣으면, 주문NO로 전에 등록한 발주서를 찾아 단가(와 전표 번호)만 채운다.
-- 수량·납기·작업지시·완료 체크는 바꾸지 않는다. 품목·규격·수량이 다른 줄은 넣지 않고 알려 준다.
-- 20261227210000_sales_handoff 뒤에 적용. 두 번 실행해도 안전하다.

-- 등록된 주문서 원본(mes_sales_orders)은 이카운트 전송 완료로 잠겨 있어 못 고친다 → 단가를 여기에 따로 두고,
-- 작업지시를 내릴 때(취소했다 다시 내릴 때도) line_prices로 옮긴다
create table if not exists public.mes_order_prices (
  sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
  prices jsonb not null default '{}'::jsonb,   -- {"줄 번호": 단가}
  slip_date date, slip_no integer check (slip_no between 1 and 99999),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.mes_order_prices enable row level security;
revoke all on public.mes_order_prices from public, anon, authenticated;

create or replace function public.apply_mes_order_prices() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  insert into public.line_prices(line_id, unit_price, amount)
  select l.id, (p.prices->>l.line_no::text)::numeric, round(l.order_qty * (p.prices->>l.line_no::text)::numeric)
    from public.mes_order_prices p join public.order_lines l on l.order_id = new.production_order_id
   where p.sales_order_id = new.sales_order_id and p.prices ? l.line_no::text
  on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
  return new;
end;
$$;
drop trigger if exists mes_order_prices_apply on public.mes_production_approvals;
create trigger mes_order_prices_apply after insert on public.mes_production_approvals for each row execute function public.apply_mes_order_prices();

-- p_apply = false: 맞춰 보기만, true: 넣기. 예전 단가는 돌려주지 않는다(금액 보기 권한이 없는 사람도 등록은 하므로 건수만)
create or replace function public.fill_mes_order_prices(p_header jsonb, p_lines jsonb, p_apply boolean) returns jsonb
    language plpgsql security definer set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v_sales uuid; v_work uuid; v_po text; v_json jsonb; v_slip integer; v_date date;
  v_new jsonb := '{}'::jsonb; diffs jsonb := '[]'::jsonb; used integer[] := '{}'; item jsonb; i integer; m record; v_price numeric; v_qty numeric;
  n_fill integer := 0; n_change integer := 0; n_same integer := 0; n_blank integer := 0; n_total integer;
begin
  if actor is null or not public.has_mes_perm('order.create') then raise exception '발주서 등록 권한이 없습니다.'; end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or p_apply is null then raise exception '잘못된 요청입니다.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 1000 then raise exception '품목이 없습니다.'; end if;
  select s.id, s.order_no, s.lines, a.production_order_id into v_sales, v_po, v_json, v_work
    from public.mes_ecount_imports e join public.mes_sales_orders s on s.id = e.sales_order_id
    left join public.mes_production_approvals a on a.sales_order_id = s.id
   where e.ecount_no = btrim(coalesce(p_header->>'number','')) limit 1;
  if not found then raise exception '전에 등록한 발주서를 찾지 못했습니다.'; end if;
  if btrim(coalesce(p_header->>'po','')) not in ('', v_po) then raise exception '발주번호가 다릅니다(MES %, PDF %).', v_po, p_header->>'po'; end if;
  if p_apply then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||v_sales::text, 0)); end if;

  drop table if exists pg_temp.mes_price_cur;
  create temp table mes_price_cur on commit drop as
    select l.line_no as no, l.id as line_id, l.item_name as name, coalesce(l.spec,'') as spec, l.order_qty as qty, coalesce(p.unit_price,0) as price
      from public.order_lines l left join public.line_prices p on p.line_id = l.id where v_work is not null and l.order_id = v_work
    union all
    select x.n::integer, null::uuid, x.v->>'name', coalesce(x.v->>'spec',''), (x.v->>'qty')::numeric,
           coalesce((select (o.prices->>x.n::text)::numeric from public.mes_order_prices o where o.sales_order_id = v_sales), nullif(x.v->>'price','')::numeric, 0)
      from jsonb_array_elements(v_json) with ordinality x(v, n) where v_work is null;
  select count(*) into n_total from pg_temp.mes_price_cur;

  for i in 1..jsonb_array_length(p_lines) loop
    item := p_lines->(i-1);
    begin
      v_qty := nullif(replace(btrim(coalesce(item->>'qty','')),',',''),'')::numeric;
      v_price := nullif(replace(btrim(coalesce(item->>'price','')),',',''),'')::numeric;
    exception when others then raise exception '%번 품목: 수량·단가는 숫자여야 합니다.', i; end;
    if v_price < 0 or v_price >= 1000000000000 then raise exception '%번 품목: 단가를 확인하세요.', i; end if;
    -- 품목명·규격·수량이 모두 같은 줄. 같은 것이 여러 줄이면 같은 줄 번호를 먼저
    select * into m from pg_temp.mes_price_cur c
     where not c.no = any(used) and c.qty = v_qty
       and upper(regexp_replace(c.name,'\s','','g')) = upper(regexp_replace(coalesce(item->>'name',''),'\s','','g'))
       and upper(regexp_replace(c.spec,'\s','','g')) = upper(regexp_replace(coalesce(item->>'spec',''),'\s','','g'))
     order by (c.no = i) desc, c.no limit 1;
    if not found then
      diffs := diffs || jsonb_build_object('side', 'pdf', 'no', i, 'name', item->>'name', 'spec', item->>'spec', 'qty', item->>'qty');
      continue;
    end if;
    used := used || m.no;
    if coalesce(v_price,0) = 0 then n_blank := n_blank + 1; continue; end if;
    if m.price = v_price then n_same := n_same + 1; continue; end if;
    if m.price = 0 then n_fill := n_fill + 1; else n_change := n_change + 1; end if;
    v_new := v_new || jsonb_build_object(m.no::text, v_price);
  end loop;
  select diffs || coalesce(jsonb_agg(jsonb_build_object('side', 'mes', 'no', c.no, 'name', c.name, 'spec', c.spec, 'qty', trim_scale(c.qty)::text) order by c.no), '[]'::jsonb)
    into diffs from pg_temp.mes_price_cur c where not c.no = any(used);

  if p_header->>'slipNo' ~ '^[1-9]\d{0,4}$' and p_header->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then v_slip := (p_header->>'slipNo')::integer; v_date := (p_header->>'date')::date; end if;
  if p_apply then
    insert into public.mes_order_prices(sales_order_id, prices, slip_date, slip_no, updated_by) values (v_sales, v_new, v_date, v_slip, actor)
    on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices,
      slip_date = coalesce(excluded.slip_date, public.mes_order_prices.slip_date), slip_no = coalesce(excluded.slip_no, public.mes_order_prices.slip_no), updated_by = actor, updated_at = now();
    insert into public.line_prices(line_id, unit_price, amount)
    select c.line_id, (v_new->>c.no::text)::numeric, round(c.qty * (v_new->>c.no::text)::numeric) from pg_temp.mes_price_cur c where c.line_id is not null and v_new ? c.no::text
    on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
  end if;
  return jsonb_build_object('order_no', v_po, 'total', n_total, 'fill', n_fill, 'change', n_change, 'same', n_same, 'blank', n_blank, 'diffs', diffs, 'slip', v_slip is not null);
end;
$$;

revoke all on function public.apply_mes_order_prices(), public.fill_mes_order_prices(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.fill_mes_order_prices(jsonb, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';

-- ===================== 20261228090000_unissued_order_prices.sql =====================
-- 작업지시 전 발주서 팝업에서도 "₩ 금액 보기"(2026-12-27 사용자: 왜 단가 보기가 없어). 읽기만 한다. 두 번 실행해도 안전하다.
-- 줄 번호별 단가: 등록 뒤 "단가만 넣기"로 채운 값(mes_order_prices)이 있으면 그 값, 없으면 등록 때 읽은 단가.
-- 금액 보기 권한(order.price)이 없으면 null을 돌려주고, 화면은 단추를 안 보여 준다.
create or replace function public.get_mes_unissued_prices(p_order_id uuid) returns jsonb
    language sql stable security definer set search_path to ''
    as $$
  select case when auth.uid() is not null and public.has_mes_perm('order.view') and public.has_mes_perm('order.price') then
    (select coalesce(jsonb_object_agg(x.n::text, coalesce(p.prices->>x.n::text, replace(btrim(x.v->>'price'),',',''), '')), '{}'::jsonb)
       from public.mes_sales_orders s
       cross join lateral jsonb_array_elements(s.lines) with ordinality x(v, n)
       left join public.mes_order_prices p on p.sales_order_id = s.id
      where s.id = p_order_id)
  end;
$$;
revoke all on function public.get_mes_unissued_prices(uuid) from public, anon, authenticated;
grant execute on function public.get_mes_unissued_prices(uuid) to authenticated;

-- ===================== 20261228120000_unissued_order_edit.sql =====================
-- 작업지시 전 발주서 수정(2026-12-27 사용자: 왜 발주서에 수정 버튼이 없어)
-- 발주서 조회 팝업의 "수정"을 작업지시 전 발주서에서도 쓴다. MES 발주서(mes_sales_orders)만 바뀌고 이카운트로는 아무것도 보내지 않는다.
--  * 권한: order.edit(발주서 수정·취소). 단가는 화면으로 주고받지 않고 여기서 그대로 지킨다(금액 보기 권한이 없는 사람도 고치므로).
--  * 이카운트에서 가져온 발주서는 재전송을 막으려고 '전송 완료'로 잠겨 있다 → 이 함수의 수정만 통과시킨다(전송 기록은 그대로라 재전송은 계속 막힘).
--    MES에서 이카운트로 보낸 발주서(가져온 것이 아닌 것)는 전처럼 못 고친다.
--  * 고치기 전·후를 mes_unissued_order_edits에 남긴다. 두 번 실행해도 안전하다.

create table if not exists public.mes_unissued_order_edits (
  id bigint generated always as identity primary key,
  sales_order_id uuid not null references public.mes_sales_orders(id) on delete cascade,
  actor uuid not null, edited_at timestamptz not null default now(),
  before jsonb not null, after jsonb not null   -- {header, lines, prices}
);
create index if not exists mes_unissued_order_edits_order_idx on public.mes_unissued_order_edits(sales_order_id, edited_at desc);
alter table public.mes_unissued_order_edits enable row level security;
revoke all on public.mes_unissued_order_edits from public, anon, authenticated;

-- 전송 잠금: 발주서 수정 함수가 연 거래(mes_order_edit_permits)의 UPDATE만 통과. 나머지는 원래 정의 그대로
create or replace function public.guard_mes_order_update() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(old.id::text, 0));
  if tg_op = 'UPDATE' and exists(select from public.mes_order_edit_permits where transaction_id = pg_catalog.pg_current_xact_id()) then
    return new;
  end if;
  if exists(select 1 from public.mes_ecount_transmissions where order_id = old.id and status in ('sending', 'success', 'unknown')) then
    raise exception 'Order is locked by Ecount transmission';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- 고칠 수 없는 까닭. 고칠 수 있으면 null
create or replace function public.mes_unissued_edit_block(p_order_id uuid) returns text
    language sql stable security definer set search_path to ''
    as $$
  select case
    when exists(select from public.mes_production_approvals where sales_order_id = p_order_id) then '이미 작업지시된 발주서입니다. 창을 닫고 다시 열어 주세요.'
    when exists(select from public.mes_work_queue_removals where sales_order_id = p_order_id) then '취소한 발주서입니다. 취소를 해제한 뒤 수정하세요.'
    when exists(select from public.mes_order_delete_requests where order_id = p_order_id) then '삭제 요청된 발주서입니다.'
    when not exists(select from public.mes_ecount_imports where sales_order_id = p_order_id)
     and exists(select from public.mes_ecount_transmissions where order_id = p_order_id and status in ('sending','success','unknown')) then 'MES에서 이카운트로 보낸 발주서라 여기서 고칠 수 없습니다.'
  end;
$$;

-- 수정창에 채울 내용(단가 제외)
create or replace function public.get_mes_unissued_for_edit(p_order_id uuid) returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare s public.mes_sales_orders; why text;
begin
  if auth.uid() is null or not public.has_mes_perm('order.edit') then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  select * into s from public.mes_sales_orders where id = p_order_id;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  why := public.mes_unissued_edit_block(p_order_id);
  if why is not null then raise exception '%', why; end if;
  return jsonb_build_object('revision', s.revision,
    'header', jsonb_build_object('customer', s.header->>'customer', 'project', s.header->>'project', 'due_date', s.header->>'due',
      'customer_contact', s.header->>'customerContact', 'our_contact', s.header->>'ourContact', 'order_remark', s.header->>'remark',
      'special_note', s.header->>'special', 'freight_terms', s.header->>'freight', 'site_address', s.header->>'address'),
    'lines', (select coalesce(jsonb_agg((v - 'price') || jsonb_build_object('no', n) order by n), '[]'::jsonb) from jsonb_array_elements(s.lines) with ordinality x(v, n)));
end;
$$;

-- p_lines: [{no(원래 줄 번호, 새 품목은 null), delete, code, item_name, spec, thickness, item_weight, item_note, order_qty, order_unit}]
-- 원래 줄은 빠짐없이 보내야 한다(지울 줄은 delete=true). 반환: {ok, notes:[안내 문구]}
create or replace function public.edit_mes_unissued_order(p_order_id uuid, p_revision integer, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); s public.mes_sales_orders; why text; h jsonb; v jsonb; old jsonb; label text; v_no integer; v_n integer := 0;
  v_qty numeric; v_unit text; v_lines jsonb := '[]'::jsonb; seen integer[] := '{}'; v_old_prices jsonb; v_prices jsonb := '{}'::jsonb;
  v_name text; v_due text; v_code text; notes text[] := '{}';
begin
  if actor is null or not public.has_mes_perm('order.edit') then raise exception '발주서를 수정할 권한이 없습니다.'; end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or p_revision is null then raise exception '수정 내용 형식이 올바르지 않습니다.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_order_id::text, 0));
  select * into s from public.mes_sales_orders where id = p_order_id for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  why := public.mes_unissued_edit_block(p_order_id);
  if why is not null then raise exception '%', why; end if;
  if s.revision <> p_revision then raise exception '그 사이에 다른 사람이 이 발주서를 고쳤습니다. 창을 닫고 다시 열어 주세요.'; end if;

  v_name := btrim(coalesce(p_header->>'customer','')); v_due := btrim(coalesce(p_header->>'due_date',''));
  if v_name = '' then raise exception '거래처명을 입력하세요.'; end if;
  if v_due <> '' and v_due !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '납기일자 형식이 올바르지 않습니다.'; end if;
  if v_due <> '' then perform v_due::date; end if;
  h := s.header || jsonb_build_object('customer', v_name, 'project', btrim(coalesce(p_header->>'project','')), 'due', v_due,
    'customerContact', btrim(coalesce(p_header->>'customer_contact','')), 'ourContact', btrim(coalesce(p_header->>'our_contact','')),
    'remark', btrim(coalesce(p_header->>'order_remark','')), 'special', coalesce(p_header->>'special_note',''),
    'freight', btrim(coalesce(p_header->>'freight_terms','')), 'address', btrim(coalesce(p_header->>'site_address','')));
  -- 거래처·프로젝트 이름이 바뀌면 옛 코드로 판매가 잡히지 않게 코드도 새 이름으로 다시 찾는다(하나로 정해질 때만)
  if v_name <> btrim(coalesce(s.header->>'customer','')) then
    select case when count(*) = 1 then min(cust_cd) end into v_code from public.ecount_customers where is_active and btrim(cust_name) = v_name;
    h := h || jsonb_build_object('customerCode', coalesce(v_code,''));
    if v_code is null then notes := notes || '거래처 목록에 같은 이름이 없어 거래처코드를 비웠습니다.'::text; end if;
  end if;
  if h->>'project' <> btrim(coalesce(s.header->>'project','')) then
    v_code := null;
    if h->>'project' <> '' then
      select case when count(*) = 1 then min(code) end into v_code from public.ecount_order_master where kind = 'project' and is_active and btrim(name) = h->>'project';
      if v_code is null then notes := notes || '프로젝트 목록에 같은 이름이 없어 프로젝트코드를 비웠습니다.'::text; end if;
    end if;
    h := (h - 'projectRequestId') || jsonb_build_object('projectCode', coalesce(v_code,''));
  end if;

  select prices into v_old_prices from public.mes_order_prices where sales_order_id = p_order_id for update;
  for v in select value from jsonb_array_elements(p_lines) loop
    v_no := nullif(v->>'no','')::integer; old := null;
    if v_no is not null then
      if v_no < 1 or v_no > jsonb_array_length(s.lines) or v_no = any(seen) then raise exception '품목 줄 번호가 맞지 않습니다. 창을 닫고 다시 열어 주세요.'; end if;
      seen := seen || v_no; old := s.lines->(v_no-1);
    end if;
    if coalesce((v->>'delete')::boolean, false) then continue; end if;
    label := case when v_no is null then '새 품목' else v_no||'번' end || ' ' || coalesce(btrim(v->>'item_name'),'');
    if btrim(coalesce(v->>'item_name','')) = '' then raise exception '%: 품목명을 입력하세요.', label; end if;
    begin v_qty := nullif(btrim(coalesce(v->>'order_qty','')),'')::numeric; exception when others then v_qty := null; end;
    if v_qty is null or v_qty <= 0 or v_qty >= 1000000000 then raise exception '%: 수량은 0보다 커야 합니다.', label; end if;
    v_unit := v->>'order_unit';
    if v_unit is null or v_unit not in ('M','EA','SET') then raise exception '%: 단위는 M·EA·SET 중 하나입니다.', label; end if;
    v_n := v_n + 1;
    v_lines := v_lines || jsonb_build_array(coalesce(old, jsonb_build_object('price','0')) || jsonb_build_object(
      'code', btrim(coalesce(v->>'code','')), 'name', btrim(v->>'item_name'), 'spec', btrim(coalesce(v->>'spec','')), 'thickness', btrim(coalesce(v->>'thickness','')),
      'weight', btrim(coalesce(v->>'item_weight','')), 'note', btrim(coalesce(v->>'item_note','')), 'unit', v_unit, 'qty', trim_scale(v_qty)::text,
      -- 품목 납기: 발주서 납기와 같던 줄은 새 납기를 따라가고, 따로 정한 줄은 그대로
      'due', case when old is null then v_due when coalesce(old->>'due','') in ('', coalesce(s.header->>'due','')) and coalesce(old->>'due','') <> '' then v_due else coalesce(old->>'due','') end));
    if v_no is not null and v_old_prices ? v_no::text then v_prices := v_prices || jsonb_build_object(v_n::text, v_old_prices->v_no::text); end if;
  end loop;
  if cardinality(seen) <> jsonb_array_length(s.lines) then raise exception '빠진 품목 줄이 있습니다. 창을 닫고 다시 열어 주세요.'; end if;
  if v_n not between 1 and 1000 then raise exception '품목이 하나 이상 있어야 합니다.'; end if;
  if h = s.header and v_lines = s.lines then return jsonb_build_object('ok', true, 'notes', '[]'::jsonb); end if;

  insert into public.mes_order_edit_permits(transaction_id) values(pg_catalog.pg_current_xact_id()) on conflict do nothing;
  update public.mes_sales_orders set header = h, lines = v_lines, revision = revision + 1, updated_at = now() where id = p_order_id;
  delete from public.mes_order_edit_permits where transaction_id = pg_catalog.pg_current_xact_id();
  if v_old_prices is not null then update public.mes_order_prices set prices = v_prices, updated_by = actor, updated_at = now() where sales_order_id = p_order_id; end if;
  insert into public.mes_unissued_order_edits(sales_order_id, actor, before, after)
    values(p_order_id, actor, jsonb_build_object('header', s.header, 'lines', s.lines, 'prices', v_old_prices), jsonb_build_object('header', h, 'lines', v_lines, 'prices', case when v_old_prices is null then null else v_prices end));
  return jsonb_build_object('ok', true, 'notes', to_jsonb(notes));
end;
$$;

revoke all on function public.guard_mes_order_update(), public.mes_unissued_edit_block(uuid), public.get_mes_unissued_for_edit(uuid), public.edit_mes_unissued_order(uuid, integer, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.get_mes_unissued_for_edit(uuid), public.edit_mes_unissued_order(uuid, integer, jsonb, jsonb) to authenticated;

-- ===================== 20261228150000_instruct_keep_header.sql =====================
-- 작업지시를 내릴 때 발주서 머리 정보가 빠지지 않게(2026-12-27 사용자 요청)
-- 원인: instruct_mes_work_order가 orders.special_note(특이사항)에 빈칸을 넣고 있었다(비고·현장주소·운임은 정상).
-- 작업지시 함수가 두 개(instruct_mes_work_order, approve_mes_sales_production)이고 앞으로 다시 쓰일 수 있으므로,
-- 함수마다 고치지 않고 두 함수가 모두 지나는 mes_production_approvals 저장 직전에 원본(mes_sales_orders.header)에서 빈칸만 채운다.
--  * 이미 값이 있으면 그대로 둔다(생산 승인 화면에서 관리자가 고쳐 쓴 특이사항 등)
--  * BEFORE INSERT: 아직 "작업지시된 발주서"가 아니어서 orders 수정 잠금에 걸리지 않는다

create or replace function public.mes_instruct_keep_header() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  h jsonb;
begin
  select header into h from public.mes_sales_orders where id=new.sales_order_id;
  if h is null then return new; end if;
  update public.orders o set
    special_note     = coalesce(nullif(btrim(o.special_note),''),     h->>'special', ''),
    order_remark     = coalesce(nullif(btrim(o.order_remark),''),     h->>'remark'),
    site_address     = coalesce(nullif(btrim(o.site_address),''),     h->>'address'),
    freight_terms    = coalesce(nullif(btrim(o.freight_terms),''),    h->>'freight'),
    customer_contact = coalesce(nullif(btrim(o.customer_contact),''), h->>'customerContact'),
    our_contact      = coalesce(nullif(btrim(o.our_contact),''),      h->>'ourContact')
  where o.id=new.production_order_id
    and ((coalesce(btrim(o.special_note),'')=''     and coalesce(btrim(h->>'special'),'')<>'')
      or (coalesce(btrim(o.order_remark),'')=''     and coalesce(btrim(h->>'remark'),'')<>'')
      or (coalesce(btrim(o.site_address),'')=''     and coalesce(btrim(h->>'address'),'')<>'')
      or (coalesce(btrim(o.freight_terms),'')=''    and coalesce(btrim(h->>'freight'),'')<>'')
      or (coalesce(btrim(o.customer_contact),'')='' and coalesce(btrim(h->>'customerContact'),'')<>'')
      or (coalesce(btrim(o.our_contact),'')=''      and coalesce(btrim(h->>'ourContact'),'')<>''));
  return new;
end;
$$;
revoke all on function public.mes_instruct_keep_header() from public, anon, authenticated;

drop trigger if exists mes_instruct_keep_header on public.mes_production_approvals;
create trigger mes_instruct_keep_header before insert on public.mes_production_approvals
  for each row execute function public.mes_instruct_keep_header();

-- ===================== 20261228180000_dispatch_unconfirm.sql =====================
-- 출고관리 "처리" 칸(2026-12-27 사용자 요청: 구매요청과 같은 방식): 출고팀 확인을 잘못 눌렀을 때 되돌리기
-- 진행중(confirmed) → 출고요청(requested). 재고·완료 표시는 출고완료 때만 움직이므로 여기서는 상태와 이력만 바꾼다.
create or replace function public.unconfirm_mes_dispatch(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_status text;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 되돌릴 수 있습니다'; end if;
  select status into v_status from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if v_status <> 'confirmed' then raise exception '진행중인 요청만 되돌릴 수 있습니다.'; end if;
  update public.dispatch_requests set status = 'requested', confirmed_at = null, confirmed_by = null, edit_unseen = false where id = p_id;
  insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (p_id, 'confirmed', 'requested', '출고팀 확인 되돌림', actor);
end;
$$;
revoke all on function public.unconfirm_mes_dispatch(uuid) from public, anon;
grant execute on function public.unconfirm_mes_dispatch(uuid) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261229090000_direct_ship.sql =====================
-- 바로 출고(2026-12-28 사용자 요청): 발주서 조회의 [출고완료]가 발주서 상태 글자만 바꿔 출고관리·출고 현황·판매 넘기기·재고에서 빠지던 것.
-- 아직 안 나간 수량만큼 출고 기록(dispatch_requests)을 만들어 출고완료로 처리한다. 재고 차감·품목 완료 표시는 원래 있던 트리거가 한다.
-- 출고관리에서 되돌리면 이 기록은 취소되고 발주서는 진행중으로 돌아간다. 이카운트로는 보내지 않는다.
alter table public.dispatch_requests add column if not exists direct boolean not null default false;

create or replace function public.ship_mes_orders_direct(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v_id uuid; o public.orders; v_req uuid; v_items integer;
  v_done jsonb := '[]'::jsonb; v_failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.has_mes_perm('dispatch.request') then raise exception '출고완료로 바꿀 권한이 없습니다'; end if;
  if coalesce(cardinality(p_order_ids), 0) not between 1 and 200 then raise exception '한 번에 1~200개 발주서를 선택하세요'; end if;
  for v_id in select distinct x from unnest(p_order_ids) x where x is not null order by x loop
    select * into o from public.orders where id = v_id for update;
    if not found then v_failed := v_failed || jsonb_build_object('order_no', '?', 'reason', '발주서를 찾을 수 없음'); continue; end if;
    if exists(select from public.mes_order_cancellations c where c.order_id = v_id) then
      v_failed := v_failed || jsonb_build_object('order_no', o.order_no, 'reason', '취소된 발주서'); continue; end if;
    if exists(select from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
               join public.order_lines l on l.id = i.line_id where l.order_id = v_id and d.status in ('requested','confirmed')) then
      v_failed := v_failed || jsonb_build_object('order_no', o.order_no, 'reason', '처리 중인 출고요청이 있음 - 출고관리에서 먼저 처리'); continue; end if;

    -- 남은 품목이 있을 때만 기록을 만든다. 운송 표시 품목(대신-착불택배 등)만 남았으면 이미 다 나간 것
    v_req := null; v_items := 0;
    if exists(select from public.order_lines l where l.order_id = v_id and regexp_replace(l.item_name, '\s', '', 'g') !~ '^대신-?(현불|착불)(택배|화물)$'
        and l.order_qty > (select coalesce(sum(i.qty),0) from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id where i.line_id = l.id and d.status = 'dispatched')) then
      insert into public.dispatch_requests(created_by, method, address, unload_at, status, confirmed_at, confirmed_by, direct)
      values (actor, 'vehicle', coalesce(nullif(btrim(o.site_address), ''), '-'), now(), 'confirmed', now(), actor, true) returning id into v_req;
      insert into public.dispatch_request_items(request_id, line_id, qty)
      select v_req, z.id, z.rest from (
        select l.id, l.order_qty - (select coalesce(sum(i.qty),0) from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id where i.line_id = l.id and d.status = 'dispatched') as rest
          from public.order_lines l where l.order_id = v_id) z where z.rest > 0;
      get diagnostics v_items = row_count;
      update public.dispatch_requests set status = 'dispatched', dispatched_at = now(), dispatched_by = actor where id = v_req;
      insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (v_req, 'confirmed', 'dispatched', '발주서 조회에서 바로 출고완료', actor);
    end if;
    if o.shipment_status is distinct from 'shipped' then
      update public.orders set shipment_status = 'shipped' where id = v_id;
      insert into public.order_shipment_status_history(order_id, previous_status, new_status, changed_by) values (v_id, o.shipment_status, 'shipped', actor);
    end if;
    v_done := v_done || jsonb_build_object('order_no', o.order_no, 'request_id', v_req, 'items', v_items);
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed);
end;
$$;

-- 바로 출고 되돌리기: 재고·완료 표시는 undo_mes_dispatch가 되돌리고, 기록은 취소로, 발주서는 진행중으로
create or replace function public.undo_mes_direct_dispatch(p_id uuid, p_reason text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := auth.uid(); res jsonb; v_order record;
begin
  if not exists(select from public.dispatch_requests where id = p_id and direct) then raise exception '바로 출고한 기록이 아닙니다.'; end if;
  res := public.undo_mes_dispatch(p_id, p_reason);
  update public.dispatch_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = actor where id = p_id;
  insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (p_id, 'confirmed', 'cancelled', '바로 출고 되돌림', actor);
  for v_order in select distinct l.order_id from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id join public.orders o on o.id = l.order_id
                  where i.request_id = p_id and o.shipment_status = 'shipped' loop
    update public.orders set shipment_status = 'in_progress' where id = v_order.order_id;
    insert into public.order_shipment_status_history(order_id, previous_status, new_status, changed_by) values (v_order.order_id, 'shipped', 'in_progress', actor);
  end loop;
  return res || jsonb_build_object('order_shipped', false);
end;
$$;
revoke all on function public.ship_mes_orders_direct(uuid[]), public.undo_mes_direct_dispatch(uuid, text) from public, anon;
grant execute on function public.ship_mes_orders_direct(uuid[]), public.undo_mes_direct_dispatch(uuid, text) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261229120000_direct_ship_info.sql =====================
-- 바로 출고한 기록에 출고방식·주소를 나중에 넣기(2026-12-29 사용자 요청): 출고관리에 "확인 필요"로 나오고, 눌러서 채운다.
-- 수량·재고·출고완료 상태는 건드리지 않는다. direct_info_at이 비어 있으면 "확인 필요". 이카운트로는 보내지 않는다.
alter table public.dispatch_requests add column if not exists direct_info_at timestamp with time zone;

create or replace function public.fill_mes_direct_dispatch(p_id uuid, p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; ch jsonb := '[]'::jsonb; x record; v_first boolean;
  v_method text := p->>'method'; v_ptype text; v_addr text := btrim(coalesce(p->>'address','')); v_unload timestamptz; v_utype text; v_send text; v_recv text;
begin
  if actor is null or not public.can_note_dispatch() then raise exception '출고 정보를 넣을 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '잘못된 요청입니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고 기록을 찾을 수 없습니다'; end if;
  if not r.direct or r.status <> 'dispatched' then raise exception '바로 출고완료한 기록에만 넣을 수 있습니다.'; end if;
  if v_method is null or v_method not in ('vehicle','parcel') or v_addr in ('','-') or length(v_addr) > 1000 then raise exception '출고방식과 주소를 확인하세요.'; end if;
  if v_method = 'vehicle' then
    v_unload := nullif(p->>'unload_at','')::timestamptz; v_utype := nullif(p->>'unload_type','');
    if v_unload is null then raise exception '하차 일시를 넣으세요.'; end if;
    if v_utype is null or v_utype not in ('당착','야상') then raise exception '도착 구분은 당착 또는 야상만 고를 수 있습니다'; end if;
  else
    v_ptype := p->>'parcel_type'; v_send := btrim(coalesce(p->>'sender_info','')); v_recv := btrim(coalesce(p->>'recipient_info',''));
    if v_ptype is null or v_ptype not in ('현불택배','착불택배','현불화물','착불화물') or v_send = '' or v_recv = '' then raise exception '택배·화물 정보를 확인하세요.'; end if;
  end if;
  v_first := r.direct_info_at is null;  -- 처음 넣을 때 앞의 값은 임시로 채워 둔 것이라 기록에 안 남김
  for x in select * from (values
      ('출고방식', case when r.method='vehicle' then '배차출고' else r.parcel_type end, case when v_method='vehicle' then '배차출고' else v_ptype end),
      ('도착 구분', r.unload_type, v_utype),
      ('하차일시', to_char(r.unload_at at time zone 'Asia/Seoul','MM-DD HH24:MI'), to_char(v_unload at time zone 'Asia/Seoul','MM-DD HH24:MI')),
      ('주소', r.address, v_addr), ('발화주', r.sender_info, v_send), ('수화주', r.recipient_info, v_recv)) t(label, old, new) loop
    if v_first and coalesce(x.new,'') <> '' then ch := ch || jsonb_build_object('label', x.label, 'before', '', 'after', x.new);
    elsif not v_first and coalesce(x.new,'') <> coalesce(x.old,'') then ch := ch || jsonb_build_object('label', x.label, 'before', coalesce(x.old,''), 'after', coalesce(x.new,'')); end if;
  end loop;
  update public.dispatch_requests set method = v_method, parcel_type = v_ptype, address = v_addr, unload_at = v_unload, unload_type = v_utype,
    sender_info = v_send, recipient_info = v_recv, direct_info_at = now() where id = p_id;
  if jsonb_array_length(ch) > 0 then insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'edit', ch, actor); end if;
  -- 차량·송장·운임도 같이(검사는 원래 함수가 함)
  perform public.save_mes_dispatch_info(p_id, p);
end;
$$;
revoke all on function public.fill_mes_direct_dispatch(uuid, jsonb) from public, anon;
grant execute on function public.fill_mes_direct_dispatch(uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20261229150000_sales_price_input.sql =====================
-- 발주서 수정창에서 단가 넣기(2026-12-29 사용자 선택 시안 A, docs/mockup/sales-price-edit.html). 판매 넘기기 [단가 입력하기]도 같은 창을 연다.
-- 발주서 단가(line_prices)에 바로 저장 → 발주서 금액 보기·거래명세서·판매가 같은 값을 쓴다.
-- 작업지시를 취소했다 다시 내려도 남도록 mes_order_prices에도 같이 둔다("단가만 넣기"와 같음). 이카운트로는 보내지 않는다.
-- p_prices = {"품목 줄 id": 단가}. 보낸 줄만 바꾸고, 0은 비우기. 돌려주는 값은 바뀐 줄 수
create or replace function public.save_mes_order_line_prices(p_order uuid, p_prices jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := auth.uid(); v_sales uuid; v_new jsonb := '{}'::jsonb; v_count integer; k text; v text; v_price numeric; l record; n integer := 0;
begin
  if actor is null or not public.has_mes_perm('order.price') or not (public.has_mes_perm('order.edit') or public.has_mes_perm('order.create') or public.has_mes_perm('dispatch.sales')) then
    raise exception '단가를 넣을 권한이 없습니다(발주서 금액 보기와, 발주서 수정 또는 판매 넘기기가 켜져 있어야 합니다).'; end if;
  if jsonb_typeof(p_prices) is distinct from 'object' or p_prices = '{}'::jsonb then raise exception '넣을 단가가 없습니다.'; end if;
  perform 1 from public.orders where id = p_order for update;
  if not found then raise exception '발주서를 찾을 수 없습니다.'; end if;
  select a.sales_order_id into v_sales from public.mes_production_approvals a where a.production_order_id = p_order limit 1;
  if v_sales is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||v_sales::text, 0));
    select jsonb_array_length(s.lines) into v_count from public.mes_sales_orders s where s.id = v_sales;
  end if;
  for k, v in select * from jsonb_each_text(p_prices) loop
    select x.id, x.line_no, x.item_name, x.order_qty, coalesce(p.unit_price, 0) as old into l
      from public.order_lines x left join public.line_prices p on p.line_id = x.id where x.order_id = p_order and x.id::text = k;
    if not found then raise exception '그사이 발주서 품목이 바뀌었습니다. 새로고침한 뒤 다시 하세요.'; end if;
    if v is null or v !~ '^\d{1,12}(\.\d{1,4})?$' then raise exception '%: 단가는 0 이상의 숫자로 넣으세요.', l.item_name; end if;
    v_price := v::numeric;
    if v_price = l.old then continue; end if;
    insert into public.line_prices(line_id, unit_price, amount) values (l.id, v_price, round(l.order_qty * v_price))
    on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
    n := n + 1;
    -- 작업지시 뒤에 새로 넣은 품목은 원본 주문서에 없는 줄이라 뺀다
    if l.line_no <= v_count then v_new := v_new || jsonb_build_object(l.line_no::text, v_price); end if;
  end loop;
  if v_new <> '{}'::jsonb then
    insert into public.mes_order_prices(sales_order_id, prices, updated_by) values (v_sales, v_new, actor)
    on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices, updated_by = actor, updated_at = now();
  end if;
  return n;
end;
$$;
revoke all on function public.save_mes_order_line_prices(uuid, jsonb) from public, anon;
grant execute on function public.save_mes_order_line_prices(uuid, jsonb) to authenticated;

-- 수정창 저장 = 발주서 수정 + 단가를 한 번에(하나라도 틀리면 둘 다 저장 안 됨). 단가는 바꾼 줄에만 "unit_price"를 붙여 보낸다
create or replace function public.edit_mes_order_priced(p_order_id uuid, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare r jsonb; v_max integer; v_prices jsonb;
begin
  perform 1 from public.orders where id = p_order_id for update;
  select coalesce(max(line_no), 0) into v_max from public.order_lines where order_id = p_order_id;
  r := public.edit_mes_order(p_order_id, p_header, p_lines);
  -- 새 품목은 보낸 차례대로 줄 번호가 이어진다(edit_mes_order와 같은 규칙)
  select coalesce(jsonb_object_agg(coalesce(x.v->>'id', l.id::text), x.v->>'unit_price'), '{}'::jsonb) into v_prices
    from (select e.v, count(*) filter (where nullif(e.v->>'id','') is null) over (order by e.n) as new_no
            from jsonb_array_elements(p_lines) with ordinality e(v, n) where not coalesce((e.v->>'delete')::boolean, false)) x
    left join public.order_lines l on nullif(x.v->>'id','') is null and l.order_id = p_order_id and l.line_no = v_max + x.new_no
   where x.v ? 'unit_price';
  if v_prices <> '{}'::jsonb then perform public.save_mes_order_line_prices(p_order_id, v_prices); end if;
  return r;
end;
$$;

-- 작업지시 전 발주서도 같은 방식. 단가는 mes_order_prices에(원본은 그대로), 작업지시를 내리면 옮겨진다
create or replace function public.edit_mes_unissued_order_priced(p_order_id uuid, p_revision integer, p_header jsonb, p_lines jsonb) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare r jsonb; x record; v_new jsonb := '{}'::jsonb;
begin
  r := public.edit_mes_unissued_order(p_order_id, p_revision, p_header, p_lines);
  for x in select e.v, row_number() over (order by e.n) as no from jsonb_array_elements(p_lines) with ordinality e(v, n)
            where not coalesce((e.v->>'delete')::boolean, false) loop
    if not x.v ? 'unit_price' then continue; end if;
    if x.v->>'unit_price' is null or x.v->>'unit_price' !~ '^\d{1,12}(\.\d{1,4})?$' then raise exception '%: 단가는 0 이상의 숫자로 넣으세요.', x.v->>'item_name'; end if;
    v_new := v_new || jsonb_build_object(x.no::text, (x.v->>'unit_price')::numeric);
  end loop;
  if v_new = '{}'::jsonb then return r; end if;
  if not public.has_mes_perm('order.price') then raise exception '단가를 넣을 권한이 없습니다(발주서 금액 보기가 켜져 있어야 합니다).'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||p_order_id::text, 0));
  insert into public.mes_order_prices(sales_order_id, prices, updated_by) values (p_order_id, v_new, auth.uid())
  on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices, updated_by = excluded.updated_by, updated_at = now();
  return r;
end;
$$;
revoke all on function public.edit_mes_order_priced(uuid, jsonb, jsonb), public.edit_mes_unissued_order_priced(uuid, integer, jsonb, jsonb) from public, anon;
grant execute on function public.edit_mes_order_priced(uuid, jsonb, jsonb), public.edit_mes_unissued_order_priced(uuid, integer, jsonb, jsonb) to authenticated;

-- 수량을 고치면 공급가액도 따라간다(예전에는 옛 수량으로 계산한 금액이 그대로 남았다)
create or replace function public.sync_mes_line_amount() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  update public.line_prices set amount = round(new.order_qty * unit_price) where line_id = new.id and unit_price > 0;
  return null;
end;
$$;
revoke all on function public.sync_mes_line_amount() from public, anon, authenticated;
drop trigger if exists mes_line_amount_sync on public.order_lines;
create trigger mes_line_amount_sync after update of order_qty on public.order_lines
  for each row when (old.order_qty is distinct from new.order_qty) execute function public.sync_mes_line_amount();
notify pgrst, 'reload schema';

-- ===================== 20261229180000_dispatch_methods.sql =====================
-- 출고방식 2개 추가(2026-12-29 사용자 요청): 직납(deliver), 분체사업부 입고(powder). 20261229120000_direct_ship_info 뒤에 적용
-- 배차처럼 주소와 날짜(unload_at)가 있고 차량을 적을 수 있다. 도착 구분(당착/야상)은 배차만. 시간을 안 정하면 00:00으로 둔다.
-- 함수는 지금 DB에 있는 것(권한 묶음 적용본)에서 필요한 줄만 바꾼다. 두 번 실행해도 안전하다. 이카운트로는 보내지 않는다.
alter table public.dispatch_requests drop constraint if exists dispatch_requests_method_check;
alter table public.dispatch_requests add constraint dispatch_requests_method_check check (method in ('vehicle','deliver','powder','parcel'));
alter table public.dispatch_requests drop constraint if exists dispatch_details_valid;
alter table public.dispatch_requests add constraint dispatch_details_valid check (
  (method in ('vehicle','deliver','powder') and unload_at is not null and parcel_type is null)
  or (method = 'parcel' and parcel_type is not null and length(trim(coalesce(sender_info,''))) > 0 and length(trim(coalesce(recipient_info,''))) > 0));

create or replace function public.mes_dispatch_method_name(p_method text, p_parcel_type text) returns text
    language sql immutable set search_path to ''
    as $$ select case p_method when 'vehicle' then '배차출고' when 'deliver' then '직납' when 'powder' then '분체사업부 입고' else p_parcel_type end $$;

do $mig$
declare m record; v_oid oid; v_n integer; v_def text; v_old text; i integer;
  c_utype text := 'v_utype := nullif(p->>''unload_type'','''');';
  c_utype2 text := 'v_utype := case when v_method = ''vehicle'' then nullif(p->>''unload_type'','''') end;';
begin
  for m in select * from (values
    ('create_dispatch_request', array[
      'NOT IN (''vehicle'',''parcel'')', 'NOT IN (''vehicle'',''deliver'',''powder'',''parcel'')',
      '(p_method=''vehicle'' AND p_unload_at IS NULL)', '(p_method<>''parcel'' AND p_unload_at IS NULL)',
      'CASE WHEN p_method=''vehicle'' THEN p_unload_at ELSE', 'CASE WHEN p_method<>''parcel'' THEN p_unload_at ELSE']),
    ('save_mes_dispatch_info', array['case when r.method=''vehicle'' then', 'case when r.method<>''parcel'' then']),
    ('edit_mes_dispatch_request', array[
      'not in (''vehicle'',''parcel'')', 'not in (''vehicle'',''deliver'',''powder'',''parcel'')',
      'if v_method = ''vehicle'' then', 'if v_method <> ''parcel'' then', c_utype, c_utype2,
      'case when r.method=''vehicle'' then ''배차출고'' else r.parcel_type end', 'public.mes_dispatch_method_name(r.method, r.parcel_type)',
      'case when v_method=''vehicle'' then ''배차출고'' else v_ptype end', 'public.mes_dispatch_method_name(v_method, v_ptype)',
      'case when v_method=''vehicle'' then', 'case when v_method<>''parcel'' then']),
    ('fill_mes_direct_dispatch', array[
      'not in (''vehicle'',''parcel'')', 'not in (''vehicle'',''deliver'',''powder'',''parcel'')',
      'if v_method = ''vehicle'' then', 'if v_method <> ''parcel'' then', c_utype, c_utype2,
      'if v_utype is null or v_utype not in (''당착'',''야상'') then', 'if v_method = ''vehicle'' and (v_utype is null or v_utype not in (''당착'',''야상'')) then',
      'case when r.method=''vehicle'' then ''배차출고'' else r.parcel_type end', 'public.mes_dispatch_method_name(r.method, r.parcel_type)',
      'case when v_method=''vehicle'' then ''배차출고'' else v_ptype end', 'public.mes_dispatch_method_name(v_method, v_ptype)'])
  ) t(fn, rep) loop
    select count(*), min(p.oid::bigint)::oid into v_n, v_oid from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = m.fn;
    if v_n <> 1 then raise exception '바꿀 함수가 1개가 아닙니다: % (%개)', m.fn, v_n; end if;
    v_def := pg_catalog.pg_get_functiondef(v_oid); v_old := v_def;
    for i in 1 .. array_length(m.rep, 1) / 2 loop
      if position(m.rep[i*2] in v_def) > 0 then continue; end if; -- 이미 바뀜
      if position(m.rep[i*2-1] in v_def) = 0 then raise exception '%: 바꿀 줄을 찾지 못했습니다: %', m.fn, m.rep[i*2-1]; end if;
      v_def := replace(v_def, m.rep[i*2-1], m.rep[i*2]);
    end loop;
    if v_def <> v_old then execute v_def; end if;
  end loop;
end
$mig$;
notify pgrst, 'reload schema';

-- ===================== 20270102090000_company_seal.sql =====================
-- 거래명세서 도장 그림(2027-01-02 사용자 요청: 이카운트 거래명세서 양식과 같게). 20261229180000_dispatch_methods 뒤에 적용
-- 도장은 아무나 내려받지 못하게 표를 직접 읽는 길은 막고, 거래명세서 인쇄 권한이 있는 사람만 함수로 읽는다. 이카운트로는 보내지 않는다.
create table if not exists public.mes_company_seal (
  id boolean primary key default true check (id),
  image text not null,
  updated_by uuid,
  updated_at timestamptz not null default now());
alter table public.mes_company_seal enable row level security;
revoke all on public.mes_company_seal from public, anon, authenticated;

create or replace function public.get_mes_company_seal() returns text
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not (public.has_mes_perm('dispatch.invoice') or public.can_manage_purchase()) then return null; end if;
  return (select image from public.mes_company_seal where id);
end;
$$;

-- p_image: 그림(data:image/png;base64,...), null이면 지움
create or replace function public.save_mes_company_seal(p_image text) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if p_image is null then delete from public.mes_company_seal where id; return; end if;
  if p_image !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' then raise exception '도장 그림 형식이 올바르지 않습니다.'; end if;
  if length(p_image) > 400000 then raise exception '도장 그림이 너무 큽니다.'; end if;
  insert into public.mes_company_seal(id, image, updated_by, updated_at) values (true, p_image, auth.uid(), now())
  on conflict (id) do update set image = excluded.image, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.get_mes_company_seal() from public, anon;
revoke all on function public.save_mes_company_seal(text) from public, anon;
grant execute on function public.get_mes_company_seal() to authenticated;
grant execute on function public.save_mes_company_seal(text) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20270102120000_weather_cache.sql =====================
-- 공장 날씨(2027-01-02 사용자 요청, 시안 dashboard-weather A). 20270102090000_company_seal 뒤에 적용
-- 서버 함수 supabase/functions/mes-weather가 기상청에서 받은 날씨를 여기에 담아 두고 모두가 같이 본다. 직원은 표를 직접 읽거나 고치지 못한다.
-- 공장 위치(기상청 격자)는 mes_ui_settings 'weather_place' {"name":"공장","nx":55,"ny":127} — 저장소에 주소를 남기지 않으려고 값은 DB에만 넣는다.
create table if not exists public.mes_weather_cache (
  place text primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now());
alter table public.mes_weather_cache enable row level security;
revoke all on public.mes_weather_cache from public, anon, authenticated;
grant select, insert, update on public.mes_weather_cache to service_role;
grant select on public.mes_ui_settings to service_role;
notify pgrst, 'reload schema';

-- ===================== 20270102150000_alarm_tasks.sql =====================
-- MES 알림 + 업무요청(2027-01-02 사용자 선택 시안 docs/mockup/mes-alarm.html C). 20270102120000_weather_cache 뒤에 적용. 두 번 실행해도 안전하다.
--  1) 자동 알림(mes_notices): 출고요청·작업지시·발주서 수정/취소·생산 완료·구매요청이 생기면 그 일을 맡는 권한이 있는 계정에게. 한 사람은 뺀다.
--     표에 붙인 트리거가 저장이 끝날 때(커밋 직전) 만든다. 알림을 만들다 오류가 나도 원래 작업은 그대로 저장된다.
--  2) 업무요청(mes_tasks): 누구나 직원 한 사람이나 부서 전체에게. 부서로 보낸 것은 그 부서에서 한 명이 완료하면 끝난다.
--  직원은 표를 직접 읽지 못하고 아래 함수로만 자기 것을 본다.

create table if not exists public.mes_notices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dispatch','work','edit','cancel','restore','done','purchase','task_done')),
  title text not null, body text not null default '',
  order_id uuid references public.orders(id) on delete cascade,
  actor uuid, dkey text not null unique,
  created_at timestamptz not null default now());
create index if not exists mes_notices_at_idx on public.mes_notices(created_at);
create index if not exists mes_notices_order_idx on public.mes_notices(order_id);
create table if not exists public.mes_notice_to (
  notice_id uuid not null references public.mes_notices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz, primary key (user_id, notice_id));
create index if not exists mes_notice_to_notice_idx on public.mes_notice_to(notice_id);
create table if not exists public.mes_tasks (
  id uuid primary key default gen_random_uuid(),
  body text not null check (btrim(body) <> '' and length(body) <= 500),
  due date,
  order_id uuid references public.orders(id) on delete set null, order_no text not null default '', customer text not null default '',
  to_user uuid references auth.users(id) on delete cascade, to_dept text,
  created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
  seen_by uuid, seen_at timestamptz, done_by uuid, done_at timestamptz, cancelled_at timestamptz,
  check ((to_user is null) <> (to_dept is null)));
create index if not exists mes_tasks_user_idx on public.mes_tasks(to_user, created_at desc);
create index if not exists mes_tasks_dept_idx on public.mes_tasks(to_dept, created_at desc);
create index if not exists mes_tasks_by_idx on public.mes_tasks(created_by, created_at desc);
create index if not exists mes_tasks_order_idx on public.mes_tasks(order_id);
alter table public.mes_notices enable row level security;
alter table public.mes_notice_to enable row level security;
alter table public.mes_tasks enable row level security;
revoke all on public.mes_notices, public.mes_notice_to, public.mes_tasks from public, anon, authenticated;

-- 이 권한이 켜진, 사용 중인 계정(has_mes_perm과 같은 기준). 관리자는 모두 받는다.
create or replace function public.mes_users_with(p_perm text) returns uuid[]
    language sql stable security definer set search_path to ''
    as $$ select coalesce(array_agg(p.user_id),'{}') from public.profiles p where p.active and (p.role = 'admin' or p_perm = any(coalesce(p.perms,
      public.mes_role_perms(p.role, exists(select 1 from public.dispatch_handlers h where h.user_id = p.user_id))))) $$;
revoke all on function public.mes_users_with(text) from public, anon, authenticated;

create or replace function public.mes_notify(p_kind text, p_title text, p_body text, p_order uuid, p_actor uuid, p_key text, p_to uuid[]) returns void
    language plpgsql security definer set search_path to ''
    as $$
declare v_id uuid;
begin
  if not exists(select from unnest(p_to) u where u is distinct from p_actor) then return; end if;
  insert into public.mes_notices(kind,title,body,order_id,actor,dkey) values (p_kind,left(p_title,200),left(p_body,300),p_order,p_actor,p_key) on conflict (dkey) do nothing returning id into v_id;
  if v_id is null then return; end if;
  insert into public.mes_notice_to(notice_id,user_id) select distinct v_id, u from unnest(p_to) u where u is distinct from p_actor;
  delete from public.mes_notices where created_at < now() - interval '90 days'; -- 오래된 알림만 지움(업무요청은 지우지 않음)
end $$;
revoke all on function public.mes_notify(text,text,text,uuid,uuid,text,uuid[]) from public, anon, authenticated;

create or replace function public.mes_notice_on_change() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
declare
  tx text := pg_current_xact_id()::text; o public.orders; d public.dispatch_requests; v_n integer; v_txt text; v_ch jsonb; v_to uuid[]; v_mine uuid[]; c_ship constant text := '^대신-?(현불|착불)(택배|화물)$';
begin
  if tg_table_name = 'dispatch_requests' then
    -- 바로 출고완료한 기록(direct)과 그사이 취소된 것은 알리지 않음
    select * into d from public.dispatch_requests where id = new.id;
    if not found or d.status <> 'requested' then return null; end if;
    select count(distinct l.order_id) into v_n from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id where i.request_id = d.id;
    select x.* into o from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id join public.orders x on x.id = l.order_id where i.request_id = d.id order by x.order_no limit 1;
    if o.id is null then return null; end if;
    perform public.mes_notify('dispatch','출고요청이 올라왔습니다', concat_ws(' · ', o.order_no||case when v_n > 1 then ' 외 '||(v_n-1)||'건' else '' end, nullif(o.customer,''),
      to_char(d.unload_at at time zone 'Asia/Seoul','FMMM/FMDD')), o.id, d.created_by, 'dispatch:'||d.id, public.mes_users_with('dispatch.handle'));
  elsif tg_table_name = 'mes_production_approvals' then
    select * into o from public.orders where id = new.production_order_id; if not found then return null; end if;
    perform public.mes_notify('work','새 작업지시서가 나왔습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), '납기 '||to_char(o.due_date,'FMMM/FMDD')), o.id, new.approved_by, 'work:'||o.id||':'||tx, public.mes_users_with('work.done'));
  elsif tg_table_name = 'mes_order_edit_history' then
    select * into o from public.orders where id = new.order_id; if not found then return null; end if;
    v_ch := public.mes_order_edit_changes(new.before, new.after); v_n := jsonb_array_length(v_ch); if v_n = 0 then return null; end if; -- 단가만 바뀐 것은 여기 안 나온다
    v_txt := (v_ch->0->>'label')||case when length(v_ch->0->>'before') <= 30 and length(v_ch->0->>'after') <= 30 then ' '||coalesce(nullif(v_ch->0->>'before',''),'빈칸')||' → '||coalesce(nullif(v_ch->0->>'after',''),'빈칸') else '' end||case when v_n > 1 then ' 외 '||(v_n-1)||'곳' else '' end;
    perform public.mes_notify('edit','발주서가 수정됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), v_txt), o.id, new.actor, 'edit:'||new.id,
      public.mes_users_with('work.done') || public.mes_users_with('dispatch.handle'));
  elsif tg_table_name = 'mes_order_cancel_log' then
    select * into o from public.orders where id = new.order_id; if not found then return null; end if;
    perform public.mes_notify(new.action, case new.action when 'cancel' then '발주서가 취소됐습니다' else '발주서 취소가 풀렸습니다' end, concat_ws(' · ', o.order_no, nullif(o.customer,'')), o.id, new.actor, 'cancel:'||new.id,
      public.mes_users_with('work.done') || public.mes_users_with('dispatch.handle') || public.mes_users_with('purchase.order'));
  elsif tg_table_name = 'mes_line_ready' then
    select x.* into o from public.order_lines l join public.orders x on x.id = l.order_id where l.id = new.line_id; if not found then return null; end if;
    if exists(select from public.order_lines l where l.order_id = o.id and regexp_replace(l.item_name,'\s','','g') !~ c_ship and not exists(select from public.mes_line_ready r where r.line_id = l.id)) then return null; end if;
    -- 출고완료가 완료 체크까지 한 것은 알리지 않음
    if exists(select from public.dispatch_requests q join public.dispatch_request_items i on i.request_id = q.id join public.order_lines l on l.id = i.line_id where l.order_id = o.id and q.status = 'dispatched' and q.dispatched_at >= now()) then return null; end if;
    -- 당사 담당자와 이름(직책은 빼고)이 같은 계정이 있으면 그 사람(과 관리자), 없으면 출고요청을 올릴 수 있는 사람 모두
    v_to := public.mes_users_with('dispatch.request');
    select array_agg(p.user_id) into v_mine from public.profiles p where p.user_id = any(v_to) and length(split_part(btrim(p.display_name),' ',1)) >= 2 and starts_with(btrim(coalesce(o.our_contact,'')), split_part(btrim(p.display_name),' ',1));
    if v_mine is not null then v_to := v_mine || array(select p.user_id from public.profiles p where p.active and p.role = 'admin'); end if;
    perform public.mes_notify('done','품목이 모두 완료됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,''), '출고요청을 올리면 됩니다'), o.id, new.ready_by, 'done:'||o.id||':'||tx, v_to);
  elsif tg_table_name = 'mes_purchase_requests' then
    -- 한 번에 올린 것은 알림 하나로
    select count(*), (array_agg(r.item_name order by r.line_no nulls last, r.item_name))[1] into v_n, v_txt from public.mes_purchase_requests r where r.requested_at = new.requested_at and r.requested_by is not distinct from new.requested_by;
    if v_n = 0 then return null; end if;
    perform public.mes_notify('purchase','구매요청이 올라왔습니다', concat_ws(' · ', nullif(new.order_no,''), v_txt||case when v_n > 1 then ' 외 '||(v_n-1)||'건' else '' end), null, new.requested_by, 'purchase:'||tx, public.mes_users_with('purchase.order'));
  end if;
  return null;
exception when others then
  raise warning 'mes_notice_on_change %: %', tg_table_name, sqlerrm; return null;
end $$;
revoke all on function public.mes_notice_on_change() from public, anon, authenticated;

do $mig$
declare t text;
begin
  foreach t in array array['dispatch_requests','mes_production_approvals','mes_order_edit_history','mes_order_cancel_log','mes_line_ready','mes_purchase_requests'] loop
    execute format('drop trigger if exists mes_notice_on_insert on public.%I', t);
    execute format('create constraint trigger mes_notice_on_insert after insert on public.%I deferrable initially deferred for each row execute function public.mes_notice_on_change()', t);
  end loop;
end $mig$;

-- 내가 받은 업무요청인가(사용 중지 계정은 아님)
create or replace function public.mes_task_mine(p_user uuid, p_dept text) returns boolean
    language sql stable security definer set search_path to ''
    as $$ select exists(select from public.profiles p where p.user_id = (select auth.uid()) and p.active and (p.user_id = p_user or (p_dept is not null and p.dept = p_dept))) $$;
revoke all on function public.mes_task_mine(uuid,text) from public, anon, authenticated;

create or replace function public.mes_task_json(t public.mes_tasks) returns jsonb
    language sql stable security definer set search_path to ''
    as $$ select jsonb_build_object('id',t.id,'body',t.body,'due',t.due,'order_id',t.order_id,'order_no',t.order_no,'customer',t.customer,
      'to',coalesce(t.to_dept,(select display_name from public.profiles where user_id=t.to_user),''),'dept',t.to_dept is not null,
      'by',coalesce((select display_name from public.profiles where user_id=t.created_by),'이름 없음'),'mine',t.created_by is not distinct from (select auth.uid()),'at',t.created_at,
      'seen_at',t.seen_at,'seen_by',(select display_name from public.profiles where user_id=t.seen_by),
      'done_at',t.done_at,'done_by',(select display_name from public.profiles where user_id=t.done_by),'cancelled_at',t.cancelled_at) $$;
revoke all on function public.mes_task_json(public.mes_tasks) from public, anon, authenticated;

-- 종·뜨는 알림: 최근 14일 알림 50개 + 아직 안 끝난 내 업무요청
create or replace function public.get_mes_inbox() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '알림을 볼 권한이 없습니다.'; end if;
  return jsonb_build_object(
    'notices',(select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc, x.id),'[]'::jsonb) from (select n.id,n.kind,n.title,n.body,n.order_id,n.created_at as at,r.read_at is not null as read,
      coalesce((select p.display_name from public.profiles p where p.user_id=n.actor),'') as by from public.mes_notice_to r join public.mes_notices n on n.id=r.notice_id
      where r.user_id=me and n.created_at > now() - interval '14 days' order by n.created_at desc, n.id limit 50) x),
    'tasks',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.due nulls last, t.created_at),'[]'::jsonb) from public.mes_tasks t where t.done_at is null and t.cancelled_at is null and public.mes_task_mine(t.to_user,t.to_dept)));
end $$;

create or replace function public.read_mes_notices(p_ids uuid[]) returns void
    language sql security definer set search_path to ''
    as $$ update public.mes_notice_to set read_at = now() where user_id = (select auth.uid()) and read_at is null and (p_ids is null or notice_id = any(p_ids)) $$;

-- 업무요청 메뉴: 받은 것 / 보낸 것(새것부터 300건)
create or replace function public.list_mes_tasks() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '업무요청을 볼 권한이 없습니다.'; end if;
  return jsonb_build_object(
    'in',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.created_at desc),'[]'::jsonb) from (select * from public.mes_tasks x where x.cancelled_at is null and public.mes_task_mine(x.to_user,x.to_dept) order by x.created_at desc limit 300) t),
    'out',(select coalesce(jsonb_agg(public.mes_task_json(t) order by t.created_at desc),'[]'::jsonb) from (select * from public.mes_tasks x where x.created_by = auth.uid() order by x.created_at desc limit 300) t));
end $$;

create or replace function public.list_mes_task_targets() returns jsonb
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  return jsonb_build_object(
    'depts',(select coalesce(jsonb_agg(d.dept order by d.dept),'[]'::jsonb) from (select distinct dept from public.profiles where active and coalesce(dept,'') <> '' and user_id <> auth.uid()) d),
    'users',(select coalesce(jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.display_name,'dept',coalesce(p.dept,'')) order by p.dept nulls last, p.display_name),'[]'::jsonb) from public.profiles p where p.active and p.user_id <> auth.uid()));
end $$;

create or replace function public.create_mes_tasks(p_users uuid[], p_depts text[], p_body text, p_due date, p_order_id uuid) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_n integer; v_m integer;
begin
  if not public.can_read() then raise exception '업무요청을 보낼 권한이 없습니다.'; end if;
  if btrim(coalesce(p_body,'')) = '' then raise exception '할 일을 적어 주세요.'; end if;
  if length(p_body) > 500 then raise exception '할 일은 500자까지 적을 수 있습니다.'; end if;
  if p_order_id is not null then select * into o from public.orders where id = p_order_id; if not found then raise exception '발주서를 찾을 수 없습니다.'; end if; end if;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_user,created_by)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),p.user_id,auth.uid() from public.profiles p where p.active and p.user_id = any(coalesce(p_users,'{}'));
  get diagnostics v_n = row_count;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_dept,created_by)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),d.dept,auth.uid() from (select distinct dept from public.profiles where active and dept <> '' and dept = any(coalesce(p_depts,'{}'))) d;
  get diagnostics v_m = row_count;
  if v_n + v_m = 0 then raise exception '받는 사람을 골라 주세요.'; end if;
  return v_n + v_m;
end $$;

-- seen 확인 / done 완료 / undo 완료 취소(받은 사람), cancel 요청 취소(보낸 사람·관리자)
create or replace function public.set_mes_task(p_id uuid, p_action text) returns void
    language plpgsql security definer set search_path to ''
    as $$
declare t public.mes_tasks; me uuid := auth.uid();
begin
  select * into t from public.mes_tasks where id = p_id for update;
  if not found or not public.can_read() then raise exception '업무요청을 찾을 수 없습니다.'; end if;
  if p_action = 'cancel' then
    if t.created_by is distinct from me and not public.is_admin() then raise exception '보낸 사람만 취소할 수 있습니다.'; end if;
    if t.done_at is not null then raise exception '이미 완료된 업무요청입니다.'; end if;
    update public.mes_tasks set cancelled_at = coalesce(cancelled_at, now()) where id = p_id; return;
  end if;
  if not public.mes_task_mine(t.to_user,t.to_dept) then raise exception '받은 사람만 처리할 수 있습니다.'; end if;
  if t.cancelled_at is not null then raise exception '보낸 사람이 취소한 업무요청입니다.'; end if;
  if p_action = 'seen' then update public.mes_tasks set seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, me) where id = p_id;
  elsif p_action = 'done' then
    if t.done_at is not null then return; end if;
    update public.mes_tasks set done_at = now(), done_by = me, seen_at = coalesce(seen_at, now()), seen_by = coalesce(seen_by, me) where id = p_id;
    if t.created_by is not null then perform public.mes_notify('task_done','업무요청을 완료했습니다', concat_ws(' · ', nullif(t.order_no,''), left(t.body,80)), t.order_id, me, 'task:'||p_id||':'||pg_current_xact_id()::text, array[t.created_by]); end if;
  elsif p_action = 'undo' then update public.mes_tasks set done_at = null, done_by = null where id = p_id;
  else raise exception '알 수 없는 처리입니다.'; end if;
end $$;

do $mig$
declare f text;
begin
  foreach f in array array['get_mes_inbox()','read_mes_notices(uuid[])','list_mes_tasks()','list_mes_task_targets()','create_mes_tasks(uuid[],text[],text,date,uuid)','set_mes_task(uuid,text)'] loop
    execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
  end loop;
end $mig$;
notify pgrst, 'reload schema';

-- ===================== 20270102180000_save_once.sql =====================
-- 같은 저장이 두 번 도착하면 한 번만 처리(2027-01-02).
-- 화면이 저장 한 번마다 고유번호(x-mes-request-id)를 붙인다. 서버가 답 없이 연결을 끊으면 브라우저가 같은 요청을 스스로 다시 보내는데,
-- 이때 번호도 같으므로 두 번째를 막는다. 첫 저장이 실패(되돌림)했으면 번호도 같이 사라져 다시 보낸 것이 정상 처리된다.
-- 번호가 없는 요청(서버 프로그램, 예전 화면)과 읽기는 그대로 통과한다.
-- 되돌리기: alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
-- (묶음에서는 뺌) begin

create table if not exists public.mes_request_keys(
  key uuid primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists mes_request_keys_created_idx on public.mes_request_keys(created_at);
alter table public.mes_request_keys enable row level security;
revoke all on public.mes_request_keys from public, anon, authenticated;

create or replace function public.mes_pre_request() returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  k text := nullif(current_setting('request.headers', true), '')::json->>'x-mes-request-id';
  u uuid;
begin
  if k is null or k !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then return; end if;
  if current_setting('transaction_read_only', true) = 'on' then return; end if;
  u := auth.uid();
  if u is null then return; end if;
  -- 같은 번호의 첫 저장이 아직 처리 중이면 여기서 끝날 때까지 기다린다
  insert into public.mes_request_keys(key, user_id) values (k::uuid, u) on conflict (key) do nothing;
  if not found then
    raise sqlstate 'PGRST' using
      message = json_build_object('code', 'MES_DUP', 'message', '이미 저장됐습니다.', 'details', null, 'hint', null)::text,
      detail = json_build_object('status', 409, 'headers', json_build_object())::text;
  end if;
  -- 이틀 지난 번호는 가끔 조금씩 지운다
  if random() < 0.02 then
    delete from public.mes_request_keys where key in (
      select r.key from public.mes_request_keys r where r.created_at < now() - interval '2 days' limit 500 for update skip locked);
  end if;
end $fn$;
revoke all on function public.mes_pre_request() from public;
grant execute on function public.mes_pre_request() to anon, authenticated, service_role;

-- 다른 입구 검사가 이미 걸려 있으면 덮어쓰지 않고 멈춘다
do $x$
declare c text;
begin
  select s into c from pg_roles r, unnest(r.rolconfig) s where r.rolname = 'authenticator' and s like 'pgrst.db_pre_request=%';
  if c is not null and c not in ('pgrst.db_pre_request=public.mes_pre_request') then raise exception '이미 다른 입구 검사가 있습니다: %', c; end if;
end $x$;
alter role authenticator set pgrst.db_pre_request = 'public.mes_pre_request';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

-- (묶음에서는 뺌) commit

-- ===================== 20270103090000_stock_kiosk.sql =====================
-- 폰 재고 넣기(키오스크, 2027-01-03 사용자 선택 시안 docs/mockup/stock-phone.html B)
-- 그림을 눌러 정한 품목명·규격으로 재고 품목을 찾고, 없으면 만들면서 바로 입고한다.
--   find: 재고로 쓰고 있는 품목이 있으면 그것만, 없으면 이카운트 품목(두께별로 여러 개일 수 있음)
--   add : 품목코드가 있으면 그 코드로, 없으면(색 이름·자른 길이 등) 품목명·규격·단위로. "재고 수량 바꾸기(stock.move)" 권한 필요
--   undo: 방금(10분 안) 내가 넣은 것만, 한 번만. 기록은 지우지 않고 빼는 줄을 더한다
-- 되돌리기: drop function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint);

create or replace function public.find_mes_kiosk_stock(p_names text[], p_spec text, p_unit text) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  v_keys text[];
  v jsonb;
begin
  if auth.uid() is null or not public.has_mes_perm('stock.move') then raise exception '재고를 넣을 권한이 없습니다.'; end if;
  if coalesce(array_length(p_names,1),0) not between 1 and 12 then raise exception '잘못된 요청입니다.'; end if;
  v_keys := array(select public.mes_stock_norm(x) from unnest(p_names) x);
  select jsonb_agg(jsonb_build_object('code', s.item_code, 'name', s.item_name, 'spec', s.spec, 'unit', s.unit,
           'on_hand', public.mes_stock_on_hand(s.id)) order by s.item_code nulls last)
    into v from public.mes_stock_items s
   where s.active and s.unit = v_unit and public.mes_stock_norm(s.item_name) = any(v_keys)
     and public.mes_stock_norm(s.spec) = public.mes_stock_norm(p_spec);
  if v is null then
    select jsonb_agg(jsonb_build_object('code', p.prod_cd, 'name', p.prod_des, 'spec', coalesce(p.size_des,''), 'unit', v_unit,
             'on_hand', coalesce(public.mes_stock_on_hand(s.id),0)) order by p.prod_cd)
      into v from (select * from public.ecount_products e where e.prod_des = any(p_names) and e.size_des = btrim(p_spec)
                     and upper(btrim(coalesce(e.unit,''))) = v_unit and e.prod_cd <> '00073' order by e.prod_cd limit 20) p
      left join public.mes_stock_items s on s.item_code = p.prod_cd;
  end if;
  return coalesce(v,'[]'::jsonb);
end;
$$;

create or replace function public.add_mes_kiosk_stock(p_code text, p_name text, p_spec text, p_unit text, p_qty numeric, p_reason text, p_memo text default '') returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_code text := nullif(btrim(coalesce(p_code,'')),'');
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  v_name text := btrim(coalesce(p_name,''));
  v_spec text := btrim(coalesce(p_spec,''));
  p public.ecount_products;
  v_id uuid;
  v_move bigint;
begin
  if actor is null or not public.has_mes_perm('stock.move') then raise exception '재고를 넣을 권한이 없습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000 then raise exception '수량을 확인하세요.'; end if;
  if btrim(coalesce(p_reason,'')) = '' then raise exception '사유를 고르세요.'; end if;
  if v_code is not null then
    if v_code = '00073' then raise exception '00073(기타품목)은 재고 품목으로 쓸 수 없습니다.'; end if;
    select id into v_id from public.mes_stock_items where upper(item_code) = upper(v_code) for update;
    if v_id is null then
      select * into p from public.ecount_products where prod_cd = v_code;
      if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', v_code; end if;
      v_name := p.prod_des; v_spec := coalesce(p.size_des,''); v_unit := upper(btrim(coalesce(nullif(btrim(coalesce(p.unit,'')),''),v_unit)));
    end if;
  else
    if v_name = '' then raise exception '품목을 고르세요.'; end if;
    select id into v_id from public.mes_stock_items where item_code is null and unit = v_unit
       and public.mes_stock_norm(item_name) = public.mes_stock_norm(v_name) and public.mes_stock_norm(spec) = public.mes_stock_norm(v_spec) for update;
  end if;
  if v_id is null then
    if v_unit not in ('M','EA','SET') then raise exception '단위가 "%"인 품목은 재고관리 메뉴에서 넣어 주세요.', v_unit; end if;
    insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (v_code, v_name, v_spec, v_unit, '완제품', 0, '', true, actor) returning id into v_id;
  else
    update public.mes_stock_items set active = true where id = v_id and not active;
  end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
  values (v_id, p_qty, 'in', left(btrim(p_reason),50), '폰 재고 넣기', left(btrim(coalesce(p_memo,'')),500), actor) returning id into v_move;
  return jsonb_build_object('move_id', v_move, 'on_hand', public.mes_stock_on_hand(v_id));
exception when unique_violation then
  raise exception '다른 사람이 같은 품목을 막 만들었습니다. 다시 눌러 주세요.';
end;
$$;

create or replace function public.undo_mes_kiosk_stock(p_move_id bigint) returns numeric
    language plpgsql security definer
    set search_path to ''
    as $$
declare m public.mes_stock_moves;
begin
  if auth.uid() is null or not public.has_mes_perm('stock.move') then raise exception '재고를 바꿀 권한이 없습니다.'; end if;
  select * into m from public.mes_stock_moves where id = p_move_id and ref = '폰 재고 넣기' and move_type = 'in' and created_by = auth.uid();
  if not found then raise exception '되돌릴 기록이 없습니다.'; end if;
  if m.created_at < now() - interval '10 minutes' then raise exception '10분이 지나 되돌릴 수 없습니다. 재고관리에서 고쳐 주세요.'; end if;
  perform 1 from public.mes_stock_items where id = m.item_id for update;
  if exists(select from public.mes_stock_moves where item_id = m.item_id and ref = '되돌림 '||m.id) then raise exception '이미 되돌렸습니다.'; end if;
  if public.mes_stock_on_hand(m.item_id) - public.mes_stock_reserved(m.item_id) < m.qty then raise exception '이미 쓴 재고라 되돌릴 수 없습니다.'; end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
  values (m.item_id, -m.qty, 'adj', '넣기 되돌림', '되돌림 '||m.id, '', auth.uid());
  return public.mes_stock_on_hand(m.item_id);
end;
$$;

revoke all on function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint) from public, anon;
grant execute on function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint) to authenticated;
notify pgrst, 'reload schema';

-- ===================== 20270103120000_web_push.sql =====================
-- 휴대폰·PC 푸시 알림(2027-01-03, TK MES 앱 2단계. 시안 docs/mockup/pwa-app.html 5). 20270102150000_alarm_tasks 뒤에 적용. 두 번 실행해도 안전하다.
--  흐름: 알림(mes_notice_to)·업무요청(mes_tasks)이 생김 → 기기마다 보낼 것(mes_push_jobs) → 서버 함수 mes-push를 깨움 → 기기로 보냄. 못 보낸 것은 1분마다 다시(4번까지).
--  발송 비밀키(VAPID)는 서버 함수가 처음 한 번 스스로 만들어 mes_push_config에 둔다. 직원 계정은 이 표를 읽지 못한다.
--  푸시에서 오류가 나도 원래 저장은 그대로 된다. 단가·금액은 넣지 않는다.
--  설치 뒤 할 일: 서버 함수 mes-push 배포(JWT 확인 켠 채로) → 대시보드 함수 화면의 [Test]로 한 번 부르기({"ok":true}).
--  되돌리기: select cron.unschedule('mes-push-tick'); drop trigger mes_push_notice on public.mes_notice_to; drop trigger mes_push_task on public.mes_tasks;
create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table public.mes_notices drop constraint if exists mes_notices_kind_check;
alter table public.mes_notices add constraint mes_notices_kind_check check (kind in ('dispatch','work','edit','cancel','restore','done','purchase','task_done','shipped','system'));
alter table public.mes_tasks add column if not exists urgent boolean not null default false;

create table if not exists public.mes_push_config (
  one boolean primary key default true check (one), url text, public_key text, private_key jsonb, anon text,
  secret text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
insert into public.mes_push_config(one) values (true) on conflict do nothing;
create table if not exists public.mes_push_devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique, p256dh text not null, auth text not null, name text not null default '', created_at timestamptz not null default now(), last_ok timestamptz);
create index if not exists mes_push_devices_user_idx on public.mes_push_devices(user_id);
create table if not exists public.mes_push_settings (user_id uuid primary key references auth.users(id) on delete cascade, off text[] not null default '{}', brief boolean not null default false);
create table if not exists public.mes_push_jobs (
  id bigint generated always as identity primary key, device_id uuid not null references public.mes_push_devices(id) on delete cascade,
  kind text not null, title text not null, body text not null default '', target jsonb not null default '{}',
  created_at timestamptz not null default now(), claimed_at timestamptz, sent_at timestamptz, tries integer not null default 0, error text);
create index if not exists mes_push_jobs_wait_idx on public.mes_push_jobs(created_at) where sent_at is null;
create index if not exists mes_push_jobs_device_idx on public.mes_push_jobs(device_id);
alter table public.mes_push_config enable row level security;
alter table public.mes_push_devices enable row level security;
alter table public.mes_push_settings enable row level security;
alter table public.mes_push_jobs enable row level security;
revoke all on public.mes_push_config, public.mes_push_devices, public.mes_push_settings, public.mes_push_jobs from public, anon, authenticated;

-- 설정에서 켜고 끄는 묶음
create or replace function public.mes_push_group(p_kind text) returns text language sql immutable set search_path to ''
    as $$ select case when p_kind in ('cancel','restore') then 'edit' when p_kind = 'task_done' then 'task' else p_kind end $$;

create or replace function public.mes_push_poke() returns void language plpgsql security definer set search_path to ''
    as $$
declare c public.mes_push_config;
begin
  select * into c from public.mes_push_config;
  if c.url is null or c.private_key is null or c.anon is null then return; end if;
  perform net.http_post(url := c.url, body := '{}'::jsonb, headers := jsonb_build_object('Content-Type','application/json','x-mes-push',c.secret,'Authorization','Bearer '||c.anon), timeout_milliseconds := 20000);
end $$;

create or replace function public.mes_push_add(p_users uuid[], p_kind text, p_title text, p_body text, p_target jsonb) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  insert into public.mes_push_jobs(device_id,kind,title,body,target)
    select d.id, p_kind, case when s.brief and p_kind in ('task','urgent') then case p_kind when 'urgent' then '🔴 긴급 생산 요청' else '업무요청이 왔습니다' end else p_title end,
           case when s.brief then '눌러서 확인하세요' else p_body end, p_target
      from public.mes_push_devices d join public.profiles p on p.user_id = d.user_id and p.active left join public.mes_push_settings s on s.user_id = d.user_id
     where d.user_id = any(p_users) and not public.mes_push_group(p_kind) = any(coalesce(s.off,'{}'));
  if found then perform public.mes_push_poke(); end if;
end $$;

create or replace function public.mes_push_on_notice() returns trigger language plpgsql security definer set search_path to ''
    as $$
declare r record;
begin
  for r in select n.id, n.kind, n.title, n.body, n.order_id, array_agg(a.user_id) u from added a join public.mes_notices n on n.id = a.notice_id group by n.id loop
    perform public.mes_push_add(r.u, r.kind, r.title, r.body, jsonb_build_object('kind',r.kind,'order_id',r.order_id,'notice',r.id));
  end loop;
  return null;
exception when others then raise warning 'mes_push_on_notice: %', sqlerrm; return null;
end $$;
create or replace function public.mes_push_on_task() returns trigger language plpgsql security definer set search_path to ''
    as $$
begin
  perform public.mes_push_add(
    array(select p.user_id from public.profiles p where p.active and (p.user_id = new.to_user or (new.to_dept is not null and p.dept = new.to_dept and p.user_id is distinct from new.created_by))),
    case when new.urgent then 'urgent' else 'task' end,
    case when new.urgent then '🔴 긴급 생산 요청' else '업무요청' end||coalesce(' · '||(select nullif(display_name,'') from public.profiles where user_id = new.created_by),''),
    concat_ws(' · ', nullif(new.order_no,''), nullif(new.customer,''), left(new.body,120), to_char(new.due,'FMMM/FMDD"까지"')), jsonb_build_object('kind','task','order_id',new.order_id));
  return null;
exception when others then raise warning 'mes_push_on_task: %', sqlerrm; return null;
end $$;
drop trigger if exists mes_push_notice on public.mes_notice_to;
create trigger mes_push_notice after insert on public.mes_notice_to referencing new table as added for each statement execute function public.mes_push_on_notice();
drop trigger if exists mes_push_task on public.mes_tasks;
create trigger mes_push_task after insert on public.mes_tasks for each row execute function public.mes_push_on_task();

-- 이름(직책 빼고)이 발주서 당사 담당자와 같은 계정. 20270102150000의 생산 완료 알림과 같은 기준
create or replace function public.mes_is_contact(p_name text, p_contact text) returns boolean language sql immutable set search_path to ''
    as $$ select length(split_part(btrim(coalesce(p_name,'')),' ',1)) >= 2 and starts_with(btrim(coalesce(p_contact,'')), split_part(btrim(p_name),' ',1)) $$;

-- 출하 완료: 당사 담당자에게(같은 이름 계정이 없으면 출고요청을 올릴 수 있는 사람 모두)
create or replace function public.mes_notice_on_shipped() returns trigger language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_to uuid[]; v_mine uuid[];
begin
  v_to := public.mes_users_with('dispatch.request');
  for o in select distinct x.* from public.dispatch_request_items i join public.order_lines l on l.id = i.line_id join public.orders x on x.id = l.order_id where i.request_id = new.id limit 20 loop
    select array_agg(p.user_id) into v_mine from public.profiles p where p.user_id = any(v_to) and public.mes_is_contact(p.display_name, o.our_contact);
    perform public.mes_notify('shipped','출하가 완료됐습니다', concat_ws(' · ', o.order_no, nullif(o.customer,'')), o.id, new.dispatched_by, 'shipped:'||new.id||':'||o.id||':'||pg_current_xact_id()::text, coalesce(v_mine, v_to));
  end loop;
  return null;
exception when others then raise warning 'mes_notice_on_shipped: %', sqlerrm; return null;
end $$;
drop trigger if exists mes_notice_on_shipped on public.dispatch_requests;
create trigger mes_notice_on_shipped after update of status on public.dispatch_requests for each row when (new.status = 'dispatched' and old.status is distinct from 'dispatched') execute function public.mes_notice_on_shipped();

-- 1분마다: 못 보낸 것 다시 깨우기, 오래된 기록 지우기, 계속 실패하면 관리자에게
create or replace function public.mes_push_tick() returns void language plpgsql security definer set search_path to ''
    as $$
declare v_bad integer;
begin
  if exists(select from public.mes_push_jobs where sent_at is null and tries < 4 and created_at > now() - interval '6 hours' and coalesce(claimed_at,created_at) < now() - interval '50 seconds') then perform public.mes_push_poke(); end if;
  select count(*) into v_bad from public.mes_push_jobs where sent_at is null and created_at > now() - interval '1 hour' and (tries >= 4 or created_at < now() - interval '10 minutes');
  if v_bad >= 3 then perform public.mes_notify('system','알림 발송에 문제가 있습니다','최근 1시간 동안 휴대폰 알림 '||v_bad||'건을 보내지 못했습니다',null,null,'system:push:'||(now() at time zone 'Asia/Seoul')::date,
    array(select user_id from public.profiles where active and role = 'admin')); end if;
  delete from public.mes_push_jobs where created_at < now() - interval '7 days';
end $$;

-- 화면에서 부르는 것 ------------------------------------------------------------
create or replace function public.get_mes_push(p_endpoint text) returns jsonb language plpgsql stable security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  return jsonb_build_object('key',(select public_key from public.mes_push_config),
    'on',exists(select from public.mes_push_devices where user_id = me and endpoint = p_endpoint),
    'brief',coalesce((select brief from public.mes_push_settings where user_id = me),false),
    'off',coalesce((select to_jsonb(off) from public.mes_push_settings where user_id = me),'[]'::jsonb),
    'kinds',(select jsonb_agg(k order by n) from (values (1,'work',public.has_mes_perm('work.done')),(2,'urgent',true),(3,'edit',public.has_mes_perm('work.done') or public.has_mes_perm('dispatch.handle') or public.has_mes_perm('purchase.order')),
      (4,'done',public.has_mes_perm('dispatch.request')),(5,'dispatch',public.has_mes_perm('dispatch.handle')),(6,'shipped',public.has_mes_perm('dispatch.request')),
      (8,'purchase',public.has_mes_perm('purchase.order')),(9,'task',true),(10,'system',public.is_admin())) v(n,k,ok) where ok));
end $$;

create or replace function public.save_mes_push_device(p_endpoint text, p_p256dh text, p_auth text, p_name text) returns void language plpgsql security definer set search_path to ''
    as $$
declare me uuid := auth.uid();
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  -- 브라우저 회사의 알림 서버 주소만 받는다
  if length(p_endpoint) > 1000 or p_endpoint !~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then raise exception '이 브라우저의 알림은 지원하지 않습니다.'; end if;
  if p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then raise exception '알림 정보를 확인하지 못했습니다.'; end if;
  insert into public.mes_push_devices(user_id,endpoint,p256dh,auth,name) values (me,p_endpoint,p_p256dh,p_auth,left(coalesce(p_name,''),60))
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, name = excluded.name;
  delete from public.mes_push_devices where id in (select id from public.mes_push_devices where user_id = me order by coalesce(last_ok,created_at) desc offset 10);
end $$;
create or replace function public.drop_mes_push_device(p_endpoint text) returns void language sql security definer set search_path to ''
    as $$ delete from public.mes_push_devices where user_id = (select auth.uid()) and endpoint = p_endpoint $$;
create or replace function public.save_mes_push_setting(p_off text[], p_brief boolean) returns void language plpgsql security definer set search_path to ''
    as $$
begin
  if not public.can_read() then raise exception '권한이 없습니다.'; end if;
  insert into public.mes_push_settings(user_id,off,brief) values (auth.uid(),array(select distinct x from unnest(p_off) x where x in ('work','urgent','edit','done','dispatch','shipped','purchase','task','system')),coalesce(p_brief,false))
    on conflict (user_id) do update set off = excluded.off, brief = excluded.brief;
end $$;
create or replace function public.test_mes_push(p_endpoint text) returns void language plpgsql security definer set search_path to ''
    as $$
declare v_id uuid;
begin
  select id into v_id from public.mes_push_devices where user_id = auth.uid() and endpoint = p_endpoint;
  if v_id is null or not public.can_read() then raise exception '이 기기는 알림 받기가 꺼져 있습니다.'; end if;
  if exists(select from public.mes_push_jobs where device_id = v_id and kind = 'test' and created_at > now() - interval '5 seconds') then raise exception '잠시 뒤 다시 눌러 주세요.'; end if;
  insert into public.mes_push_jobs(device_id,kind,title,body,target) values (v_id,'test','TK MES 시험 알림','이 기기로 알림이 잘 옵니다.','{"kind":"test"}');
  perform public.mes_push_poke();
end $$;

-- 서버 함수(mes-push)만 부르는 것 ------------------------------------------------
create or replace function public.mes_push_setup(p_url text, p_public text, p_private jsonb, p_anon text) returns void language sql security definer set search_path to ''
    as $$ update public.mes_push_config set url = p_url, public_key = p_public, private_key = p_private, anon = p_anon where private_key is null $$;
create or replace function public.mes_push_get_config() returns jsonb language sql stable security definer set search_path to ''
    as $$ select to_jsonb(c) from public.mes_push_config c $$;
create or replace function public.claim_mes_push() returns jsonb language sql security definer set search_path to ''
    as $$
  with w as (select j.id from public.mes_push_jobs j where j.sent_at is null and j.tries < 4 and j.created_at > now() - interval '6 hours' and (j.claimed_at is null or j.claimed_at < now() - interval '50 seconds') order by j.id limit 50 for update skip locked),
       c as (update public.mes_push_jobs j set claimed_at = now(), tries = j.tries + 1 from w where j.id = w.id returning j.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'title',c.title,'body',c.body,'target',c.target,'endpoint',d.endpoint,'p256dh',d.p256dh,'auth',d.auth)),'[]'::jsonb)
    from c join public.mes_push_devices d on d.id = c.device_id join public.profiles p on p.user_id = d.user_id and p.active $$;
create or replace function public.finish_mes_push(p_results jsonb) returns void language plpgsql security definer set search_path to ''
    as $$
declare r record;
begin
  for r in select * from jsonb_to_recordset(p_results) as x(id bigint, ok boolean, gone boolean, error text) loop
    if r.gone then delete from public.mes_push_devices d using public.mes_push_jobs j where j.id = r.id and d.id = j.device_id;
    elsif r.ok then update public.mes_push_jobs set sent_at = now(), error = null where id = r.id; update public.mes_push_devices d set last_ok = now() from public.mes_push_jobs j where j.id = r.id and d.id = j.device_id;
    else update public.mes_push_jobs set error = left(r.error,200) where id = r.id; end if;
  end loop;
end $$;

-- 업무요청에 [긴급] 추가(나머지는 20270102150000 그대로)
create or replace function public.mes_task_json(t public.mes_tasks) returns jsonb
    language sql stable security definer set search_path to ''
    as $$ select jsonb_build_object('id',t.id,'body',t.body,'due',t.due,'urgent',t.urgent,'order_id',t.order_id,'order_no',t.order_no,'customer',t.customer,
      'to',coalesce(t.to_dept,(select display_name from public.profiles where user_id=t.to_user),''),'dept',t.to_dept is not null,
      'by',coalesce((select display_name from public.profiles where user_id=t.created_by),'이름 없음'),'mine',t.created_by is not distinct from (select auth.uid()),'at',t.created_at,
      'seen_at',t.seen_at,'seen_by',(select display_name from public.profiles where user_id=t.seen_by),
      'done_at',t.done_at,'done_by',(select display_name from public.profiles where user_id=t.done_by),'cancelled_at',t.cancelled_at) $$;
drop function if exists public.create_mes_tasks(uuid[],text[],text,date,uuid);
create or replace function public.create_mes_tasks(p_users uuid[], p_depts text[], p_body text, p_due date, p_order_id uuid, p_urgent boolean default false) returns integer
    language plpgsql security definer set search_path to ''
    as $$
declare o public.orders; v_n integer; v_m integer;
begin
  if not public.can_read() then raise exception '업무요청을 보낼 권한이 없습니다.'; end if;
  if btrim(coalesce(p_body,'')) = '' then raise exception '할 일을 적어 주세요.'; end if;
  if length(p_body) > 500 then raise exception '할 일은 500자까지 적을 수 있습니다.'; end if;
  if p_order_id is not null then select * into o from public.orders where id = p_order_id; if not found then raise exception '발주서를 찾을 수 없습니다.'; end if; end if;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_user,created_by,urgent)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),p.user_id,auth.uid(),coalesce(p_urgent,false) from public.profiles p where p.active and p.user_id = any(coalesce(p_users,'{}'));
  get diagnostics v_n = row_count;
  insert into public.mes_tasks(body,due,order_id,order_no,customer,to_dept,created_by,urgent)
    select btrim(p_body),p_due,o.id,coalesce(o.order_no,''),coalesce(o.customer,''),d.dept,auth.uid(),coalesce(p_urgent,false) from (select distinct dept from public.profiles where active and dept <> '' and dept = any(coalesce(p_depts,'{}'))) d;
  get diagnostics v_m = row_count;
  if v_n + v_m = 0 then raise exception '받는 사람을 골라 주세요.'; end if;
  return v_n + v_m;
end $$;

do $mig$
declare f text;
begin
  foreach f in array array['mes_push_group(text)','mes_push_poke()','mes_push_add(uuid[],text,text,text,jsonb)','mes_push_on_notice()','mes_push_on_task()','mes_is_contact(text,text)','mes_notice_on_shipped()','mes_push_tick()','mes_task_json(public.mes_tasks)',
    'mes_push_setup(text,text,jsonb,text)','mes_push_get_config()','claim_mes_push()','finish_mes_push(jsonb)'] loop
    execute 'revoke all on function public.'||f||' from public, anon, authenticated';
  end loop;
  foreach f in array array['mes_push_setup(text,text,jsonb,text)','mes_push_get_config()','claim_mes_push()','finish_mes_push(jsonb)'] loop execute 'grant execute on function public.'||f||' to service_role'; end loop;
  foreach f in array array['get_mes_push(text)','save_mes_push_device(text,text,text,text)','drop_mes_push_device(text)','save_mes_push_setting(text[],boolean)','test_mes_push(text)','create_mes_tasks(uuid[],text[],text,date,uuid,boolean)'] loop
    execute 'revoke all on function public.'||f||' from public, anon'; execute 'grant execute on function public.'||f||' to authenticated';
  end loop;
end $mig$;
select cron.schedule('mes-push-tick','* * * * *','select public.mes_push_tick()');
notify pgrst, 'reload schema';
