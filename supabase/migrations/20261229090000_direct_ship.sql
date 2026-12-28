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
