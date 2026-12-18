-- 품목관리: 이카운트 품목 전체를 쭉 보여 주고, 품목마다 "재고 사용" 알약 버튼으로 켜고 끄기(2026-12-18 사용자 요청)
--   "하나하나 재고 입력하기 번거롭다 → 품목관리에 전부 나오게 하고 재고 사용 여부는 알약 버튼, 재고 사용 품목만 모아 보는 필터"
-- 재고 사용 = 그 품목코드의 재고 품목(mes_stock_items)이 있고 active. 끄면 active=false(기록은 남음), 다시 켜면 active=true.
-- 이카운트 품목 목록은 읽기만 한다.

-- 품목 목록(쪽 나눔). p_filter: all(전체) / used(재고 사용) / unused(재고 안 씀). 검색은 낱말마다 코드·품목명·규격.
create or replace function public.list_mes_stock_products(p_term text, p_filter text, p_offset integer, p_limit integer) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  q text := left(btrim(coalesce(p_term,'')), 100);
  f text := coalesce(p_filter,'all');
  lim integer := least(greatest(coalesce(p_limit,100),1),200);
  off integer := least(greatest(coalesce(p_offset,0),0),1000000);
  w text[];
  base text := ' from public.ecount_products p left join public.mes_stock_items s on s.item_code = p.prod_cd where true';
  v_total bigint;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if f not in ('all','used','unused') then raise exception '잘못된 요청입니다.'; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  for i in 1..coalesce(array_length(w,1),0) loop
    base := base || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  if f = 'used' then base := base || ' and s.active';
  elsif f = 'unused' then base := base || ' and (s.id is null or not s.active)';
  end if;
  execute 'select count(*)' || base using w into v_total;
  execute 'select coalesce(jsonb_agg(jsonb_build_object(''prod_cd'', r.prod_cd, ''prod_des'', r.prod_des, ''size_des'', r.size_des, ''unit'', r.unit,'
       || ' ''stock_id'', r.sid, ''active'', coalesce(r.active,false), ''kind'', r.kind, ''stock_unit'', r.sunit, ''safety_qty'', r.safety_qty, ''note'', r.note,'
       || ' ''on_hand'', case when r.sid is null then null else (select coalesce(sum(m.qty),0) from public.mes_stock_moves m where m.item_id = r.sid) end) order by r.prod_cd), ''[]''::jsonb)'
       || ' from (select p.prod_cd, p.prod_des, p.size_des, p.unit, s.id sid, s.active, s.kind, s.unit sunit, s.safety_qty, s.note'
       || base || ' order by p.prod_cd limit $2 offset $3) r'
    using w, lim, off into v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

-- 재고 사용 켜기/끄기. 처음 켜면 이카운트 품목명·규격으로 재고 품목을 만든다(구분 완제품, 안전재고 0).
-- 이카운트 단위가 M·EA·SET가 아니면 p_unit으로 골라 보내야 한다.
create or replace function public.set_mes_stock_product(p_code text, p_on boolean, p_unit text default null) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  p public.ecount_products;
  v_id uuid;
  v_unit text;
begin
  if actor is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  select * into p from public.ecount_products where prod_cd = btrim(coalesce(p_code,''));
  if not found then raise exception '이카운트 품목 목록에 없는 품목코드입니다: %', p_code; end if;
  if p.prod_cd = '00073' then raise exception '00073(기타품목)은 재고 품목으로 쓸 수 없습니다.'; end if;
  select id into v_id from public.mes_stock_items where item_code = p.prod_cd for update;
  if v_id is not null then
    update public.mes_stock_items set active = coalesce(p_on,false) where id = v_id;
    return v_id;
  end if;
  if not coalesce(p_on,false) then return null; end if;
  v_unit := upper(btrim(coalesce(nullif(btrim(coalesce(p_unit,'')),''), p.unit, '')));
  if v_unit not in ('M','EA','SET') then
    raise exception '이카운트 단위가 "%"입니다. 재고 단위(M·EA·SET)를 골라 주세요.', coalesce(p.unit,'');
  end if;
  insert into public.mes_stock_items(item_code, item_name, spec, unit, kind, safety_qty, note, active, created_by)
  values (p.prod_cd, p.prod_des, coalesce(p.size_des,''), v_unit, '완제품', 0, '', true, actor)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.list_mes_stock_products(text, text, integer, integer) from public, anon;
revoke all on function public.set_mes_stock_product(text, boolean, text) from public, anon;
grant execute on function public.list_mes_stock_products(text, text, integer, integer) to authenticated;
grant execute on function public.set_mes_stock_product(text, boolean, text) to authenticated;
notify pgrst, 'reload schema';
