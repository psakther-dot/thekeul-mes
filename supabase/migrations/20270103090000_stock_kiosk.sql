-- 폰 재고 넣기(키오스크, 2027-01-03 사용자 선택 시안 docs/mockup/stock-phone.html B)
-- 그림을 눌러 정한 품목명·규격으로 재고 품목을 찾고, 없으면 만들면서 바로 입고한다.
--   find: 재고로 쓰고 있는 품목이 있으면 그것만, 없으면 이카운트 품목(두께별로 여러 개일 수 있음)
--   add : 품목코드가 있으면 그 코드로, 없으면(색 이름·자른 길이 등) 품목명·규격·단위로. "재고 수량 바꾸기(stock.move)" 권한 필요
--   undo: 방금(10분 안) 내가 넣은 것만, 한 번만. 기록은 지우지 않고 빼는 줄을 더한다
-- 되돌리기: drop function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint);

create or replace function public.find_mes_kiosk_stock(p_names text[], p_spec text, p_unit text) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  v_keys text[];
  v jsonb;
begin
  if auth.uid() is null or not public.has_mes_perm('stock.move') then raise exception '재고를 넣을 권한이 없습니다.'; end if;
  if coalesce(array_length(p_names,1),0) not between 1 and 12 then raise exception '잘못된 요청입니다.'; end if;
  v_keys := array(select public.mes_stock_norm(x) from unnest(p_names) x);
  select jsonb_agg(jsonb_build_object('code', s.item_code, 'name', s.item_name, 'spec', s.spec, 'unit', s.unit,
           'on_hand', public.mes_stock_on_hand(s.id)) order by s.item_code nulls last)
    into v from public.mes_stock_items s
   where s.active and s.unit = v_unit and public.mes_stock_norm(s.item_name) = any(v_keys)
     and public.mes_stock_norm(s.spec) = public.mes_stock_norm(p_spec);
  if v is null then
    select jsonb_agg(jsonb_build_object('code', p.prod_cd, 'name', p.prod_des, 'spec', coalesce(p.size_des,''), 'unit', v_unit,
             'on_hand', coalesce(public.mes_stock_on_hand(s.id),0)) order by p.prod_cd)
      into v from (select * from public.ecount_products e where e.prod_des = any(p_names) and e.size_des = btrim(p_spec)
                     and upper(btrim(coalesce(e.unit,''))) = v_unit and e.prod_cd <> '00073' order by e.prod_cd limit 20) p
      left join public.mes_stock_items s on s.item_code = p.prod_cd;
  end if;
  return coalesce(v,'[]'::jsonb);
end;
$$;

create or replace function public.add_mes_kiosk_stock(p_code text, p_name text, p_spec text, p_unit text, p_qty numeric, p_reason text, p_memo text default '') returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_code text := nullif(btrim(coalesce(p_code,'')),'');
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  v_name text := btrim(coalesce(p_name,''));
  v_spec text := btrim(coalesce(p_spec,''));
  p public.ecount_products;
  v_id uuid;
  v_move bigint;
begin
  if actor is null or not public.has_mes_perm('stock.move') then raise exception '재고를 넣을 권한이 없습니다.'; end if;
  if p_qty is null or p_qty <= 0 or p_qty >= 1000000 then raise exception '수량을 확인하세요.'; end if;
  if btrim(coalesce(p_reason,'')) = '' then raise exception '사유를 고르세요.'; end if;
  if v_code is not null then
    if v_code = '00073' then raise exception '00073(기타품목)은 재고 품목으로 쓸 수 없습니다.'; end if;
    select id into v_id from public.mes_stock_items where upper(item_code) = upper(v_code) for update;
    if v_id is null then
      select * into p from public.ecount_products where prod_cd = v_code;
      if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', v_code; end if;
      v_name := p.prod_des; v_spec := coalesce(p.size_des,''); v_unit := upper(btrim(coalesce(nullif(btrim(coalesce(p.unit,'')),''),v_unit)));
    end if;
  else
    if v_name = '' then raise exception '품목을 고르세요.'; end if;
    select id into v_id from public.mes_stock_items where item_code is null and unit = v_unit
       and public.mes_stock_norm(item_name) = public.mes_stock_norm(v_name) and public.mes_stock_norm(spec) = public.mes_stock_norm(v_spec) for update;
  end if;
  if v_id is null then
    if v_unit not in ('M','EA','SET') then raise exception '단위가 "%"인 품목은 재고관리 메뉴에서 넣어 주세요.', v_unit; end if;
    insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (v_code, v_name, v_spec, v_unit, '완제품', 0, '', true, actor) returning id into v_id;
  else
    update public.mes_stock_items set active = true where id = v_id and not active;
  end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
  values (v_id, p_qty, 'in', left(btrim(p_reason),50), '폰 재고 넣기', left(btrim(coalesce(p_memo,'')),500), actor) returning id into v_move;
  return jsonb_build_object('move_id', v_move, 'on_hand', public.mes_stock_on_hand(v_id));
exception when unique_violation then
  raise exception '다른 사람이 같은 품목을 막 만들었습니다. 다시 눌러 주세요.';
end;
$$;

create or replace function public.undo_mes_kiosk_stock(p_move_id bigint) returns numeric
    language plpgsql security definer
    set search_path to ''
    as $$
declare m public.mes_stock_moves;
begin
  if auth.uid() is null or not public.has_mes_perm('stock.move') then raise exception '재고를 바꿀 권한이 없습니다.'; end if;
  select * into m from public.mes_stock_moves where id = p_move_id and ref = '폰 재고 넣기' and move_type = 'in' and created_by = auth.uid();
  if not found then raise exception '되돌릴 기록이 없습니다.'; end if;
  if m.created_at < now() - interval '10 minutes' then raise exception '10분이 지나 되돌릴 수 없습니다. 재고관리에서 고쳐 주세요.'; end if;
  perform 1 from public.mes_stock_items where id = m.item_id for update;
  if exists(select from public.mes_stock_moves where item_id = m.item_id and ref = '되돌림 '||m.id) then raise exception '이미 되돌렸습니다.'; end if;
  if public.mes_stock_on_hand(m.item_id) - public.mes_stock_reserved(m.item_id) < m.qty then raise exception '이미 쓴 재고라 되돌릴 수 없습니다.'; end if;
  insert into public.mes_stock_moves(item_id, qty, move_type, reason, ref, memo, created_by)
  values (m.item_id, -m.qty, 'adj', '넣기 되돌림', '되돌림 '||m.id, '', auth.uid());
  return public.mes_stock_on_hand(m.item_id);
end;
$$;

revoke all on function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint) from public, anon;
grant execute on function public.find_mes_kiosk_stock(text[],text,text), public.add_mes_kiosk_stock(text,text,text,text,numeric,text,text), public.undo_mes_kiosk_stock(bigint) to authenticated;
notify pgrst, 'reload schema';
