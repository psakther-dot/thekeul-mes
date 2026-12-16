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
