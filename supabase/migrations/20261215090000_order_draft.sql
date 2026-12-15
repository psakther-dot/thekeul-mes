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
