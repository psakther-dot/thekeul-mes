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
