-- 운영 DB 반영 묶음 (2026-12-13). supabase/migrations 의 아래 29개 파일을 순서대로 이어 붙인 것(내용 수정 없음).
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
