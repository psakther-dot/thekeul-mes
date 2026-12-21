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
