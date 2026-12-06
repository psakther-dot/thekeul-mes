-- 작업대기 추가 기능
-- 1) 작업대기 목록에서 발주서 삭제(숨김) / 되살리기
--    발주서(mes_sales_orders) 자체는 지우지 않는다(이카운트 전송 기록과 연결될 수 있어서). 작업대기 목록에서만 빠지고, '삭제됨'에서 되살릴 수 있다.
--    삭제된 발주서는 저장·작업지시가 막힌다(기존 '생산 승인 관리'로도 막힘).
-- 2) 발주서 조회(작업지시서) → 작업대기로 되돌리기
--    작업대기에서 작업지시한 발주서만, 아직 아무 작업도 안 된 경우(생산 실적·출고요청·출고 처리·재고 이동·변경 요청·첨부파일 없음)에만 된다.
--    작업지시서(orders/order_lines/line_stages/line_prices/line_work_notes)와 작업지시 기록(mes_production_approvals)을 지우고,
--    작업대기에 저장해 둔 공정 지정(mes_work_plans)은 그대로 남겨 다시 고치거나 작업지시할 수 있게 한다.
-- 권한: 작업대기와 같다(관리자·생산관리·영업).

-- 이력 종류 추가: remove(작업대기 삭제), restore(되살리기), return(작업대기로 되돌리기)
alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_action_check;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_action_check
  check (action in ('save','instruct','remove','restore','return'));
-- 작업지시서를 되돌려 지워도 이력은 남도록
alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_production_order_id_fkey;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_production_order_id_fkey
  foreign key (production_order_id) references public.orders(id) on delete set null;
alter table public.mes_work_plan_history add column if not exists memo text;

create table if not exists public.mes_work_queue_removals (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    removed_by uuid not null references auth.users(id),
    removed_at timestamp with time zone not null default now()
);
alter table public.mes_work_queue_removals enable row level security;
drop policy if exists mes_work_queue_removals_read on public.mes_work_queue_removals;
create policy mes_work_queue_removals_read on public.mes_work_queue_removals for select to authenticated using (public.can_plan_work());
revoke all on public.mes_work_queue_removals from anon, authenticated;
grant select on public.mes_work_queue_removals to authenticated;

-- 삭제된 발주서는 저장·작업지시 금지(어느 경로로든)
create or replace function public.guard_mes_work_queue_removed() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if exists(select from public.mes_work_queue_removals where sales_order_id=new.sales_order_id) then
    raise exception '작업대기에서 삭제된 발주서입니다. 되살린 뒤 진행하세요.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_mes_work_queue_removed() from public, anon, authenticated;
drop trigger if exists mes_work_plans_removed_guard on public.mes_work_plans;
create trigger mes_work_plans_removed_guard before insert or update on public.mes_work_plans
  for each row execute function public.guard_mes_work_queue_removed();
drop trigger if exists mes_production_approvals_removed_guard on public.mes_production_approvals;
create trigger mes_production_approvals_removed_guard before insert on public.mes_production_approvals
  for each row execute function public.guard_mes_work_queue_removed();

-- 작업대기 목록: 삭제된 발주서도 removed_at을 붙여 돌려준다(화면의 '삭제됨'에서 되살리기용)
create or replace function public.list_mes_work_queue() returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '작업대기 조회 권한이 없습니다.'; end if;
  select coalesce(jsonb_agg(row_data order by due nulls last, order_no), '[]'::jsonb) into result
  from (
    select s.order_no, nullif(s.header->>'due','') as due,
      jsonb_build_object(
        'id', s.id, 'order_no', s.order_no, 'revision', s.revision, 'updated_at', s.updated_at,
        'customer', coalesce(s.header->>'customer',''), 'project', coalesce(s.header->>'project',''),
        'order_date', coalesce(s.header->>'date',''), 'due', coalesce(s.header->>'due',''),
        'line_count', jsonb_array_length(s.lines),
        'set_count', (select count(*) from jsonb_array_elements(case when p.sales_revision=s.revision then p.lines else '[]'::jsonb end) with ordinality as x(v,n)
                       where n <= jsonb_array_length(s.lines) and (jsonb_array_length(coalesce(v->'stages','[]'::jsonb))>0 or coalesce((v->>'none')::boolean,false))),
        'saved_at', p.saved_at, 'plan_stale', p.sales_order_id is not null and p.sales_revision<>s.revision,
        'removed_at', r.removed_at
      ) as row_data
    from public.mes_sales_orders s
    left join public.mes_work_plans p on p.sales_order_id=s.id
    left join public.mes_work_queue_removals r on r.sales_order_id=s.id
    where not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
      and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
      and jsonb_typeof(s.lines)='array'
  ) q;
  return result;
end;
$$;

-- 작업대기에서 삭제(숨김). 결과: {"done":[발주번호...], "failed":[{"order_no","reason"}...]}
create or replace function public.remove_mes_work_queue(p_order_ids uuid[]) returns jsonb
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
  if actor is null or not public.can_plan_work() then raise exception '작업대기 삭제 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '삭제할 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if exists(select from public.mes_production_approvals where sales_order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '이미 작업지시됨'); continue;
    end if;
    if exists(select from public.mes_work_queue_removals where sales_order_id=oid) then done := done || to_jsonb(s.order_no); continue; end if;
    insert into public.mes_work_queue_removals(sales_order_id, removed_by) values(oid, actor);
    insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
      values(oid, 'remove', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
    done := done || to_jsonb(s.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

-- 삭제한 발주서를 작업대기로 되살리기
create or replace function public.restore_mes_work_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  s public.mes_sales_orders;
  done jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '되살릴 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then continue; end if;
    delete from public.mes_work_queue_removals where sales_order_id=oid;
    if found then
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
        values(oid, 'restore', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
      done := done || to_jsonb(s.order_no);
    end if;
  end loop;
  return jsonb_build_object('done', done, 'failed', '[]'::jsonb);
end;
$$;

-- 작업지시서(orders.id)를 작업대기로 되돌리기. 발주서마다 따로 처리(하나가 안 돼도 나머지는 진행).
create or replace function public.return_mes_orders_to_queue(p_order_ids uuid[]) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  oid uuid;
  o public.orders;
  a public.mes_production_approvals;
  reason text;
  done jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if actor is null or not public.can_plan_work() then raise exception '작업대기로 되돌릴 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '되돌릴 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    select * into o from public.orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '작업지시서 없음'); continue; end if;
    select * into a from public.mes_production_approvals where production_order_id=oid;
    if not found then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '주문서 입력으로 만든 발주서가 아님(이전 자료)'); continue;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.sales_order_id::text,0));
    perform 1 from public.orders where id=oid for update;
    reason := case
      when exists(select from public.production_entries e join public.order_lines l on l.id=e.line_id where l.order_id=oid)
        or exists(select from public.production_corrections c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '생산 실적 있음'
      when exists(select from public.dispatch_request_items d join public.order_lines l on l.id=d.line_id where l.order_id=oid)
        or exists(select from public.dispatch_request_additions d join public.order_lines l on l.id=d.line_id where l.order_id=oid) then '출고요청 있음'
      when o.shipment_status<>'in_progress' or exists(select from public.order_shipment_status_history h where h.order_id=oid) then '출고 처리 이력 있음'
      when exists(select from public.stock_movements m join public.order_lines l on l.id=m.line_id where l.order_id=oid) then '재고 이동 기록 있음'
      when exists(select from public.mes_production_changes c join public.order_lines l on l.id=c.line_id where l.order_id=oid) then '공정 변경 요청 이력 있음'
      when exists(select from public.order_attachments t where t.order_id=oid) then '첨부파일 있음'
      when exists(select from public.mes_order_delete_requests d where d.order_id=a.sales_order_id) then '삭제 요청된 발주서'
      else null end;
    if reason is not null then failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', reason); continue; end if;
    -- 작업지시 기록을 먼저 지워야 잠금 장치(guard_approved_production_order_changes)가 작업지시서 삭제를 허용한다
    begin
      delete from public.mes_production_approvals where production_order_id=oid;
      delete from public.orders where id=oid; -- 품목·공정·단가·특이사항은 함께 지워짐(on delete cascade)
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor, memo)
        values(a.sales_order_id, 'return', a.sales_revision, a.line_plan, actor, '작업지시서 '||o.order_no||' 삭제 후 작업대기로');
      done := done || to_jsonb(o.order_no);
    exception when others then -- 이 발주서만 원래대로 두고 다음 발주서 계속
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '연결된 기록이 있어 되돌릴 수 없음('||sqlerrm||')');
    end;
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.remove_mes_work_queue(uuid[]), public.restore_mes_work_queue(uuid[]), public.return_mes_orders_to_queue(uuid[]) from public, anon;
grant execute on function public.remove_mes_work_queue(uuid[]), public.restore_mes_work_queue(uuid[]), public.return_mes_orders_to_queue(uuid[]) to authenticated;
