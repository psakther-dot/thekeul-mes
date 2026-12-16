-- 운영 DB 반영 묶음 (2026-12-13). supabase/migrations 의 아래 15개 파일을 순서대로 이어 붙인 것(내용 수정 없음).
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

do $guard$
begin
  if exists(select from auth.users where email='admin@local.test') then
    raise exception '테스트 DB입니다(admin@local.test 있음). 운영 DB 주소인지 확인하세요.';
  end if;
  if to_regclass('public.mes_work_plans') is null then
    raise exception '2026-12-06 묶음이 반영되지 않은 DB입니다. 먼저 확인하세요.';
  end if;
  if to_regclass('public.mes_processes') is not null or to_regclass('public.mes_outsource_moves') is not null then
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
