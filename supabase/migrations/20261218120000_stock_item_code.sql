-- 품목관리(재고관리 하위 메뉴, 2026-12-18 사용자 요청: "재고는 품목 코드로 관리해야 한다")
-- 재고 품목(mes_stock_items)에 이카운트 품목코드(ecount_products.prod_cd)를 붙인다.
--   - 코드가 있는 재고 품목: 품목명·규격은 이카운트 품목 목록 값으로 저장, 같은 품목 기준 = 품목코드 + 단위.
--   - 코드가 없는 재고 품목(예전에 이름으로 만든 것): 지금처럼 품목명 + 규격 + 단위로 찾는다. 품목관리에서 코드를 연결할 수 있다.
--   - 발주서 품목의 코드는 발주서(mes_sales_orders.lines[i].code)에서 읽는다. 00073(기타품목)은 코드로 보지 않는다.
-- 앞 migration(20261218090000_stock.sql)의 함수 4개(list_mes_stock, save_mes_stock_item, 작업지시 예약 트리거, 입고 대기)를 바꾼다.
-- 이카운트 품목 목록은 읽기만 한다(이카운트로 보내지 않음).

alter table public.mes_stock_items add column if not exists item_code text
  check (item_code is null or (btrim(item_code) <> '' and length(item_code) <= 20));

-- 같은 품목 기준: 코드 있는 것은 코드, 코드 없는 것은 품목명·규격·단위
drop index if exists public.mes_stock_items_key;
create unique index if not exists mes_stock_items_code_key on public.mes_stock_items (upper(item_code)) where item_code is not null;
create unique index if not exists mes_stock_items_key on public.mes_stock_items (public.mes_stock_norm(item_name), public.mes_stock_norm(spec), unit) where item_code is null;

-- 발주서 품목(코드·품목명·규격·단위)에 맞는 재고 품목 찾기
--   코드가 있으면(00073 제외): 같은 코드 + 같은 단위. 없으면 코드 없는 재고 품목 중 품목명·규격·단위가 같은 것.
--   코드가 없으면: 품목명·규격·단위가 같은 것.
create or replace function public.mes_stock_match(p_code text, p_name text, p_spec text, p_unit text) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$
  select s.id from public.mes_stock_items s
   where s.unit = upper(btrim(coalesce(p_unit,'')))
     and (
       (nullif(btrim(coalesce(p_code,'')),'') is not null and btrim(p_code) <> '00073' and upper(s.item_code) = upper(btrim(p_code)))
       or ((s.item_code is null or nullif(btrim(coalesce(p_code,'')),'') is null or btrim(p_code) = '00073')
           and public.mes_stock_norm(s.item_name) = public.mes_stock_norm(p_name)
           and public.mes_stock_norm(s.spec) = public.mes_stock_norm(p_spec)))
   order by (upper(s.item_code) is not distinct from upper(btrim(coalesce(p_code,'')))) desc, (s.item_code is null) desc
   limit 1
$$;

-- 재고 현황: item_code 추가
create or replace function public.list_mes_stock() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'item_code', i.item_code, 'item_name', i.item_name, 'spec', i.spec, 'unit', i.unit, 'kind', i.kind,
      'safety_qty', i.safety_qty, 'note', i.note, 'active', i.active,
      'on_hand', coalesce(m.q, 0), 'reserved', coalesce(a.r, 0),
      'moves', coalesce(m.n, 0),
      'last_at', m.last_at, 'last_type', lm.move_type, 'last_qty', lm.qty, 'last_reason', lm.reason)
      order by i.kind, i.item_name, i.spec), '[]'::jsonb)
    from public.mes_stock_items i
    left join (select item_id, sum(qty) q, count(*) n, max(created_at) last_at from public.mes_stock_moves group by item_id) m on m.item_id = i.id
    left join (select item_id, sum(qty - used_qty) r from public.mes_stock_allocations where released_at is null group by item_id) a on a.item_id = i.id
    left join lateral (select move_type, qty, reason from public.mes_stock_moves x where x.item_id = i.id order by created_at desc, id desc limit 1) lm on true
   where auth.uid() is not null
$$;

-- 품목 등록·수정(품목코드 추가). 코드가 있으면 품목명·규격은 이카운트 품목 목록 값으로 저장.
drop function if exists public.save_mes_stock_item(uuid, text, text, text, text, numeric, text, boolean);
create or replace function public.save_mes_stock_item(p_id uuid, p_item_code text, p_item_name text, p_spec text, p_unit text, p_kind text, p_safety_qty numeric, p_note text, p_active boolean) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_id uuid;
  v_code text := nullif(btrim(coalesce(p_item_code,'')),'');
  v_name text := btrim(coalesce(p_item_name,''));
  v_spec text := btrim(coalesce(p_spec,''));
  v_unit text := upper(btrim(coalesce(p_unit,'')));
  old public.mes_stock_items;
  used boolean := false;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if v_unit not in ('M','EA','SET') then raise exception '단위는 M·EA·SET 중 하나입니다.'; end if;
  if p_kind not in ('완제품','구매품') then raise exception '구분은 완제품 또는 구매품입니다.'; end if;
  if p_safety_qty is not null and (p_safety_qty < 0 or p_safety_qty >= 1000000000) then raise exception '안전재고를 확인하세요.'; end if;
  if v_code = '00073' then raise exception '00073(기타품목)은 재고 품목코드로 쓸 수 없습니다.'; end if;
  if v_code is not null then
    select p.prod_cd, p.prod_des, coalesce(p.size_des,'') into v_code, v_name, v_spec
      from public.ecount_products p where lower(p.prod_cd) = lower(v_code);
    if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', p_item_code; end if;
    if exists(select from public.mes_stock_items where upper(item_code) = upper(v_code) and id is distinct from p_id) then
      raise exception '이미 등록된 품목코드입니다: %', v_code;
    end if;
  else
    if v_name = '' then raise exception '품목명을 입력하세요.'; end if;
    if exists(select from public.mes_stock_items where item_code is null and id is distinct from p_id
               and public.mes_stock_norm(item_name)=public.mes_stock_norm(v_name) and public.mes_stock_norm(spec)=public.mes_stock_norm(v_spec) and unit=v_unit) then
      raise exception '같은 품목(품목명·규격·단위)이 이미 있습니다.';
    end if;
  end if;
  if p_id is null then
    insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
    values (v_code, v_name, v_spec, v_unit, p_kind, coalesce(p_safety_qty,0), btrim(coalesce(p_note,'')), coalesce(p_active,true), actor)
    returning id into v_id;
  else
    select * into old from public.mes_stock_items where id = p_id for update;
    if not found then raise exception '품목이 없습니다.'; end if;
    used := exists(select from public.mes_stock_moves where item_id=p_id) or exists(select from public.mes_stock_allocations where item_id=p_id);
    if used then
      -- 입출고·예약 기록이 있으면: 단위는 못 바꿈, 붙은 코드는 못 바꿈(코드 없는 품목에 코드를 처음 붙이는 것은 됨)
      if old.unit <> v_unit then raise exception '입출고 기록이 있는 품목은 단위를 바꿀 수 없습니다.'; end if;
      if old.item_code is not null and upper(old.item_code) is distinct from upper(v_code) then
        raise exception '입출고 기록이 있는 품목은 품목코드를 바꾸거나 뺄 수 없습니다.';
      end if;
      if old.item_code is null and v_code is null
         and (public.mes_stock_norm(old.item_name)<>public.mes_stock_norm(v_name) or public.mes_stock_norm(old.spec)<>public.mes_stock_norm(v_spec)) then
        raise exception '입출고 기록이 있는 품목은 품목명·규격을 바꿀 수 없습니다(품목코드를 연결하면 코드 기준으로 바뀝니다).';
      end if;
    end if;
    update public.mes_stock_items set item_code=v_code, item_name=v_name, spec=v_spec, unit=v_unit, kind=p_kind,
      safety_qty=coalesce(p_safety_qty,0), note=btrim(coalesce(p_note,'')), active=coalesce(p_active,true)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
exception when unique_violation then
  raise exception '같은 품목이 이미 있습니다(품목코드 또는 품목명·규격·단위).';
end;
$$;

-- 작업지시 → 재고 예약: 발주서 품목코드로 재고 품목을 찾는다(코드 없으면 품목명·규격·단위)
create or replace function public.mes_stock_allocate_on_instruct() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  i integer; v_use numeric; l public.order_lines; v_item uuid; v_avail numeric; v_lines jsonb;
begin
  if jsonb_typeof(new.line_plan) is distinct from 'array' then return new; end if;
  select s.lines into v_lines from public.mes_sales_orders s where s.id = new.sales_order_id;
  for i in 0..jsonb_array_length(new.line_plan)-1 loop
    v_use := nullif(new.line_plan->i->>'stockUse','')::numeric;
    if v_use is null or v_use <= 0 then continue; end if;
    select * into l from public.order_lines where order_id = new.production_order_id and line_no = i+1;
    if not found then continue; end if;
    if v_use > l.order_qty then raise exception '%번 품목: 재고 사용 수량이 발주 수량보다 많습니다.', i+1; end if;
    v_item := public.mes_stock_match(v_lines->i->>'code', l.item_name, l.spec, l.order_unit);
    if v_item is null then raise exception '%번 품목(%): 재고 품목이 아닙니다.', i+1, l.item_name; end if;
    perform 1 from public.mes_stock_items where id = v_item for update;
    v_avail := public.mes_stock_on_hand(v_item) - public.mes_stock_reserved(v_item);
    if v_use > v_avail then
      raise exception '%번 품목(%): 가용 재고 %보다 많이 쓸 수 없습니다. 다시 확인하세요.', i+1, l.item_name, trim_scale(v_avail);
    end if;
    insert into public.mes_stock_allocations(line_id, item_id, qty, created_by) values (l.id, v_item, v_use, new.approved_by);
    if v_use >= l.order_qty then
      insert into public.mes_line_ready(line_id, ready_at, ready_by) values (l.id, now(), new.approved_by) on conflict (line_id) do nothing;
    end if;
  end loop;
  return new;
end;
$$;

-- 입고 대기: 품목코드(item_code)를 함께 돌려주고, 재고 품목은 코드 기준으로 찾는다
create or replace function public.list_mes_stock_cancel_candidates() returns jsonb
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(jsonb_agg(x order by x->>'cancelled_at' desc, (x->>'line_no')::int), '[]'::jsonb) from (
    select jsonb_build_object(
      'line_id', l.id, 'line_no', l.line_no, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'item_code', nullif(nullif(btrim(so.lines->(l.line_no-1)->>'code'),''),'00073'),
      'item_name', l.item_name, 'spec', l.spec, 'unit', l.order_unit, 'cancelled_at', c.cancelled_at,
      'qty', greatest(l.order_qty - coalesce(a.qty,0) - greatest(coalesce(d.sent,0) - coalesce(a.used_qty,0), 0), 0),
      'item_id', public.mes_stock_match(so.lines->(l.line_no-1)->>'code', l.item_name, l.spec, l.order_unit)) x
      from public.mes_order_cancellations c
      join public.orders o on o.id = c.order_id
      join public.order_lines l on l.order_id = o.id
      join public.mes_line_ready rd on rd.line_id = l.id
      left join public.mes_production_approvals pa on pa.production_order_id = o.id
      left join public.mes_sales_orders so on so.id = pa.sales_order_id
      left join public.mes_stock_allocations a on a.line_id = l.id
      left join (select i.line_id, sum(i.qty) sent from public.dispatch_request_items i join public.dispatch_requests r on r.id = i.request_id
                  where r.status = 'dispatched' group by i.line_id) d on d.line_id = l.id
     where auth.uid() is not null
       and not exists(select from public.mes_stock_moves m where m.line_id = l.id and m.reason = '취소 발주 잔량')
       and not exists(select from public.mes_ui_settings u where u.key = 'stock_cancel_skip:'||l.id::text)
  ) t where (x->>'qty')::numeric > 0
$$;

-- 품목관리 검색: 이카운트 품목 목록에서 품목코드·품목명·규격으로 찾기(띄어쓰기로 나눈 낱말이 모두 들어간 것, 최대 50개)
-- 기존 search_ecount_products(주문서 입력용, 코드로만 찾음)는 바꾸지 않는다. 읽기만 함.
create or replace function public.search_mes_stock_products(p_term text) returns table(prod_cd text, prod_des text, size_des text, unit text)
    language plpgsql stable
    set search_path to ''
    as $$
declare
  q text := btrim(coalesce(p_term,''));
  w text[];
  sql text := 'select p.prod_cd::text, p.prod_des::text, p.size_des::text, p.unit::text from public.ecount_products p where true';
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if length(q) not between 1 and 100 then return; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  -- 낱말마다 조건을 따로 붙여야 글자 조각 색인(idx_ecount_products_code_trgm·name·size)을 쓴다
  for i in 1..coalesce(array_length(w,1),0) loop
    sql := sql || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  sql := sql || ' order by (lower(p.prod_cd) = $2) desc, p.prod_des, p.size_des, p.prod_cd limit 50';
  return query execute sql using w, lower(q);
end;
$$;

revoke all on function public.search_mes_stock_products(text) from public, anon;
grant execute on function public.search_mes_stock_products(text) to authenticated;
revoke all on function public.mes_stock_match(text, text, text, text) from public, anon;
revoke all on function public.save_mes_stock_item(uuid, text, text, text, text, text, numeric, text, boolean) from public, anon;
grant execute on function public.mes_stock_match(text, text, text, text) to authenticated;
grant execute on function public.save_mes_stock_item(uuid, text, text, text, text, text, numeric, text, boolean) to authenticated;
notify pgrst, 'reload schema';
