-- 구매 입고: 주문보다 많이 들어왔을 때 남는 수량을 재고로(2026-12-23 사용자 선택 시안 A: docs/mockup/purchase-overreceive.html)
-- 예: 100 주문 → 120 입고. 주문분 100은 지금처럼(재고에 더하기·발주서 몫 찜), 남는 20은 따로 "재고로 넣기".
--   - 남는 것을 재고로 넣을 때 맞는 재고 품목이 없으면 그 자리에서 재고 품목으로 만든다(품목관리 "재고 사용" 켜짐, 구분 구매품).
--     꺼져 있던 재고 품목이면 다시 켠다. 단위가 M·EA·SET이 아니면 만들 수 없다는 안내.
--   - 남는 것을 넣은 양은 extra_qty에 따로 남긴다(구매 목록 "+20 재고" 표시). 재고에 넣은 전체 양(stocked_qty)에도 더해서
--     [입고 되돌리기]를 누르면 남는 것까지 같이 빠진다.
-- receive_mes_purchase_request: 인자 4개 → 5개(p_extra_to_stock, 기본 false). 같은 이름 함수가 두 개 생기지 않게 예전 것을 지우고 다시 만든다.
-- unreceive_mes_purchase_request: 되돌릴 때 extra_qty도 0으로(그 밖에는 20261222150000_purchase_unreceive.sql과 같음).

alter table public.mes_purchase_requests add column if not exists extra_qty numeric not null default 0 check (extra_qty >= 0);

drop function if exists public.receive_mes_purchase_request(uuid, numeric, boolean, boolean);

create or replace function public.receive_mes_purchase_request(p_id uuid, p_qty numeric, p_to_stock boolean, p_reserve boolean, p_extra_to_stock boolean default false) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  r public.mes_purchase_requests; l public.order_lines; v_item uuid; v_status text; v_total numeric;
  v_sent numeric; v_alloc public.mes_stock_allocations; v_add numeric := 0; o public.orders;
  v_over numeric; v_main numeric; v_extra numeric := 0; v_xitem uuid; v_unit text; v_ref text; v_stocked numeric := 0;
begin
  if actor is null or not public.can_manage_purchase() then raise exception '입고 처리 권한이 없습니다(관리자·생산관리).'; end if;
  select * into r from public.mes_purchase_requests where id = p_id for update;
  if not found then raise exception '구매요청이 없습니다.'; end if;
  if r.status <> 'ordered' then raise exception '주문함 상태만 입고할 수 있습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000000 then raise exception '입고 수량을 확인하세요.'; end if;
  v_total := r.received_qty + p_qty;
  v_status := case when v_total >= r.qty then 'received' else 'ordered' end;
  -- 이번 입고 중 주문보다 더 온 양(앞서 이미 넘친 것은 빼고)
  v_over := greatest(0, v_total - r.qty) - greatest(0, r.received_qty - r.qty);
  v_main := p_qty - v_over;
  select * into o from public.orders where id = r.order_id;
  v_ref := concat_ws(' ', coalesce(o.order_no, r.order_no), o.customer);

  -- 주문분: 지금처럼 재고에 더하고 발주서 몫으로 찜
  if coalesce(p_to_stock, false) and v_main > 0 then
    v_item := coalesce(r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_item is null then raise exception '맞는 재고 품목이 없습니다. 품목관리에서 먼저 재고 품목으로 등록하거나, 재고 기록을 끄고 입고하세요.'; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_item, v_main, 'in', '구매 입고', v_ref, '구매요청 입고', actor);
    v_stocked := v_main;
    if coalesce(p_reserve, false) and r.line_id is not null
       and not exists(select from public.mes_order_cancellations c where c.order_id = r.order_id) then
      select * into l from public.order_lines where id = r.line_id;
      if found then
        select coalesce(sum(i.qty), 0) into v_sent from public.dispatch_request_items i join public.dispatch_requests d on d.id = i.request_id
         where i.line_id = l.id and d.status = 'dispatched';
        select * into v_alloc from public.mes_stock_allocations where line_id = l.id for update;
        if found then
          if v_alloc.released_at is null and v_alloc.item_id = v_item then
            v_add := greatest(0, least(v_main, l.order_qty - v_sent - (v_alloc.qty - v_alloc.used_qty)));
            if v_add > 0 then update public.mes_stock_allocations set qty = qty + v_add where line_id = l.id; end if;
          end if;
        else
          v_add := greatest(0, least(v_main, l.order_qty - v_sent));
          if v_add > 0 then insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_add, actor); end if;
        end if;
      end if;
    end if;
  end if;

  -- 남는 것: 재고로(재고 품목이 없으면 만든다). 찜하지 않는다(누구나 쓸 수 있는 재고)
  if coalesce(p_extra_to_stock, false) and v_over > 0 then
    v_xitem := coalesce(v_item, r.stock_item_id, public.mes_stock_match(r.item_code, r.item_name, r.spec, r.unit));
    if v_xitem is null then
      v_unit := upper(btrim(coalesce(r.unit, '')));
      if v_unit not in ('M','EA','SET') then
        raise exception '단위가 "%"이라 재고 품목으로 만들 수 없습니다(M·EA·SET만). 남는 수량 재고 넣기를 끄고 입고하세요.', coalesce(r.unit, '');
      end if;
      if nullif(btrim(coalesce(r.item_code, '')), '') is not null and btrim(r.item_code) <> '00073'
         and exists(select from public.mes_stock_items s where upper(s.item_code) = upper(btrim(r.item_code))) then
        raise exception '품목코드 %가 다른 단위로 재고 품목에 있습니다. 품목관리에서 확인하세요.', r.item_code;
      end if;
      insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
      values (case when btrim(coalesce(r.item_code, '')) in ('', '00073') then null else btrim(r.item_code) end,
              r.item_name, coalesce(r.spec, ''), v_unit, '구매품', 0, '구매 입고 남는 수량으로 등록', true, actor)
      returning id into v_xitem;
    else
      update public.mes_stock_items set active = true where id = v_xitem and not active;
    end if;
    -- 한 요청의 재고 품목은 하나(되돌리기가 한 품목에서 뺀다)
    if v_item is not null and v_xitem <> v_item then raise exception '주문분과 남는 수량의 재고 품목이 다릅니다.'; end if;
    if r.stock_item_id is not null and r.stocked_qty > 0 and v_xitem <> r.stock_item_id then
      raise exception '앞서 입고한 재고 품목과 다릅니다. 품목관리에서 확인하세요.';
    end if;
    perform 1 from public.mes_stock_items where id = v_xitem for update;
    insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
    values (v_xitem, v_over, 'in', '구매 입고', v_ref, '주문보다 더 들어온 수량', actor);
    v_extra := v_over;
    v_stocked := v_stocked + v_over;
    v_item := v_xitem;
  end if;

  update public.mes_purchase_requests
     set received_qty = v_total, status = v_status, stock_item_id = coalesce(v_item, stock_item_id),
         stocked_qty = stocked_qty + v_stocked, reserved_qty = reserved_qty + v_add, extra_qty = extra_qty + v_extra,
         received_by = actor, received_at = now()
   where id = p_id;
  return jsonb_build_object('status', v_status, 'received_qty', v_total, 'stock_in', v_stocked > 0, 'reserved', v_add, 'extra', v_extra, 'over', v_over);
end;
$$;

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
     set status = 'ordered', received_qty = 0, stocked_qty = 0, reserved_qty = 0, extra_qty = 0, received_by = null, received_at = null
   where id = p_id;
  return jsonb_build_object('unstocked', r.stocked_qty, 'unreserved', v_unres);
end;
$$;

revoke all on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) from public, anon;
grant execute on function public.receive_mes_purchase_request(uuid, numeric, boolean, boolean, boolean) to authenticated;
revoke all on function public.unreceive_mes_purchase_request(uuid) from public, anon;
grant execute on function public.unreceive_mes_purchase_request(uuid) to authenticated;
notify pgrst, 'reload schema';
