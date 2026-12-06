-- 흐름 변경: 발주서 등록 → 발주서 조회(작업지시 전) → 선택해서 '작업대기로' → 작업대기(공정 지정) → 작업지시
-- 새로 등록한 발주서는 바로 작업대기에 들어가지 않고, 발주서 조회에서 '작업대기로' 보낸 것만 작업대기에 보인다.
-- 권한: 작업대기와 같다(관리자·생산관리·영업). 단가는 돌려주지 않는다.

alter table public.mes_work_plan_history drop constraint if exists mes_work_plan_history_action_check;
alter table public.mes_work_plan_history add constraint mes_work_plan_history_action_check
  check (action in ('save','instruct','remove','restore','return','queue'));

-- 작업대기로 보낸 발주서
create table if not exists public.mes_work_queue_entries (
    sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
    sent_by uuid not null references auth.users(id),
    sent_at timestamp with time zone not null default now()
);
alter table public.mes_work_queue_entries enable row level security;
drop policy if exists mes_work_queue_entries_read on public.mes_work_queue_entries;
create policy mes_work_queue_entries_read on public.mes_work_queue_entries for select to authenticated using (public.can_plan_work());
revoke all on public.mes_work_queue_entries from anon, authenticated;
grant select on public.mes_work_queue_entries to authenticated;

-- 작업대기 목록: 작업대기로 보낸 발주서(삭제한 것은 removed_at 표시)만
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
        'removed_at', r.removed_at, 'sent_at', e.sent_at
      ) as row_data
    from public.mes_sales_orders s
    left join public.mes_work_plans p on p.sales_order_id=s.id
    left join public.mes_work_queue_removals r on r.sales_order_id=s.id
    left join public.mes_work_queue_entries e on e.sales_order_id=s.id
    where (e.sales_order_id is not null or r.sales_order_id is not null)
      and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
      and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
      and jsonb_typeof(s.lines)='array'
  ) q;
  return result;
end;
$$;

-- 발주서 조회용: 작업지시 전 발주서(작업대기로 보냈는지 함께). 작업대기에서 삭제한 것·삭제 요청된 것은 제외. 단가 제외.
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
      'queued_at', e.sent_at
    ) order by s.order_no desc), '[]'::jsonb) into result
  from public.mes_sales_orders s
  left join public.mes_work_queue_entries e on e.sales_order_id=s.id
  where jsonb_typeof(s.lines)='array'
    and not exists(select from public.mes_production_approvals a where a.sales_order_id=s.id)
    and not exists(select from public.mes_order_delete_requests d where d.order_id=s.id)
    and not exists(select from public.mes_work_queue_removals r where r.sales_order_id=s.id);
  return result;
end;
$$;

-- 발주서 조회에서 작업지시 전 발주서를 작업대기로 보내기. 결과: {"done":[발주번호], "failed":[{"order_no","reason"}]}
create or replace function public.send_mes_orders_to_queue(p_order_ids uuid[]) returns jsonb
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
  if actor is null or not public.can_plan_work() then raise exception '작업대기로 보낼 권한이 없습니다.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) not between 1 and 200 then raise exception '작업대기로 보낼 발주서를 선택하세요.'; end if;
  foreach oid in array p_order_ids loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(oid::text,0));
    select * into s from public.mes_sales_orders where id=oid;
    if not found then failed := failed || jsonb_build_object('order_no', oid::text, 'reason', '발주서 없음'); continue; end if;
    if exists(select from public.mes_production_approvals where sales_order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '이미 작업지시됨'); continue;
    end if;
    if exists(select from public.mes_order_delete_requests where order_id=oid) then
      failed := failed || jsonb_build_object('order_no', s.order_no, 'reason', '삭제 요청된 발주서'); continue;
    end if;
    if exists(select from public.mes_work_queue_entries where sales_order_id=oid) then done := done || to_jsonb(s.order_no); continue; end if;
    insert into public.mes_work_queue_entries(sales_order_id, sent_by) values(oid, actor);
    insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor)
      values(oid, 'queue', s.revision, coalesce((select lines from public.mes_work_plans where sales_order_id=oid), '[]'::jsonb), actor);
    done := done || to_jsonb(s.order_no);
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

-- 작업지시서 → 작업대기 되돌리기: 되돌린 발주서는 작업대기 목록에 바로 보이도록 '보낸 발주서'로 기록 (나머지는 20261206150000과 같음)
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
    begin
      delete from public.mes_production_approvals where production_order_id=oid;
      delete from public.orders where id=oid;
      insert into public.mes_work_queue_entries(sales_order_id, sent_by) values(a.sales_order_id, actor)
        on conflict (sales_order_id) do update set sent_by=excluded.sent_by, sent_at=now();
      insert into public.mes_work_plan_history(sales_order_id, action, sales_revision, lines, actor, memo)
        values(a.sales_order_id, 'return', a.sales_revision, a.line_plan, actor, '작업지시서 '||o.order_no||' 삭제 후 작업대기로');
      done := done || to_jsonb(o.order_no);
    exception when others then
      failed := failed || jsonb_build_object('order_no', o.order_no, 'reason', '연결된 기록이 있어 되돌릴 수 없음('||sqlerrm||')');
    end;
  end loop;
  return jsonb_build_object('done', done, 'failed', failed);
end;
$$;

revoke all on function public.list_mes_unissued_orders(), public.send_mes_orders_to_queue(uuid[]) from public, anon;
grant execute on function public.list_mes_unissued_orders(), public.send_mes_orders_to_queue(uuid[]) to authenticated;
