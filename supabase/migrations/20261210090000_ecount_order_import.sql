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
