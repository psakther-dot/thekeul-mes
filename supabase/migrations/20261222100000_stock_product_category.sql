-- 품목관리: 대분류(트레이·덕트·기타) · 세부(C/T, C/D …) · 재질(GI, GI+분체, HR, HR+분체, H.D.G, P/M, 기타)로 고르기
-- (2026-12-22 사용자 요청: "트레이랑 덕트 같은 카테고리 나눠서 대분류로 선택", "재질도 선택 — GI, HR, HDG, GI+분체")
-- 이카운트 품목의 분류 칸(class_cd 등)은 비어 있어서 품목명으로 나눈다. 이카운트 품목 표(ecount_products)는 바꾸지 않는다(읽기만).
--   세부 = 품목명 앞글자: C/T, M/T, CABLE TRAY → 트레이 / C/D, P/D, CABLE DUCT, PERFORATED → 덕트 / 나머지 → 기타
--   재질 = 품목명 끝 괄호: (GI+분체)·(GI+분)·(G.I+분체) → GI+분체, (HR+분체)·(HR+분) → HR+분체, (H.D.G) → H.D.G,
--          (GI)·(G.I) → GI, (HR) → HR, (P/M) → P/M, 나머지 → 기타
-- list_mes_stock_products에 p_cat·p_part·p_mat·p_counts를 더한다(기존 4개 값만 보내는 호출도 그대로 동작).
-- 돌려주는 값에 groups(세부·재질별 품목 수, 검색어·재고 사용 필터 반영)를 더해 화면의 탭·칩 숫자로 쓴다.

drop function if exists public.list_mes_stock_products(text, text, integer, integer);

create or replace function public.list_mes_stock_products(p_term text, p_filter text, p_offset integer, p_limit integer,
    p_cat text default 'all', p_part text default '', p_mat text default '', p_counts boolean default true) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  q text := left(btrim(coalesce(p_term,'')), 100);
  f text := coalesce(p_filter,'all');
  c text := coalesce(nullif(p_cat,''),'all');
  pt text := coalesce(p_part,'');
  m text := coalesce(p_mat,'');
  lim integer := least(greatest(coalesce(p_limit,100),1),200);
  off integer := least(greatest(coalesce(p_offset,0),0),1000000);
  w text[];
  -- 세부·재질 식(품목명으로 계산). 함수로 빼지 않고 글자로 넣어 줄마다 빠르게 계산되게 한다.
  part_x constant text := $x$(case
      when upper(ltrim(p.prod_des)) like 'C/T%' then 'C/T' when upper(ltrim(p.prod_des)) like 'M/T%' then 'M/T'
      when upper(ltrim(p.prod_des)) like 'CABLE TRAY%' then 'CABLE TRAY'
      when upper(ltrim(p.prod_des)) like 'C/D%' then 'C/D' when upper(ltrim(p.prod_des)) like 'P/D%' then 'P/D'
      when upper(ltrim(p.prod_des)) like 'CABLE DUCT%' then 'CABLE DUCT' when upper(ltrim(p.prod_des)) like 'PERFORATED%' then 'PERFORATED'
    end)$x$;
  mat_x constant text := $x$(case
      when upper(p.prod_des) ~ 'G\.?I\s*\+\s*분(체)?\s*\)?\s*$' then 'GI+분체'
      when upper(p.prod_des) ~ 'HR\s*\+\s*분(체)?\s*\)?\s*$' then 'HR+분체'
      when upper(p.prod_des) ~ 'H\.?D\.?G\.?\s*\)?\s*$' then 'H.D.G'
      when upper(p.prod_des) ~ 'G\.?I\s*\)\s*$' then 'GI'
      when upper(p.prod_des) ~ 'HR\s*\)\s*$' then 'HR'
      when upper(p.prod_des) ~ 'P/M\s*\)\s*$' then 'P/M'
      else '기타'
    end)$x$;
  base text := ' from public.ecount_products p left join public.mes_stock_items s on s.item_code = p.prod_cd where true';
  sel text := '';
  v_groups jsonb := null;
  v_total bigint;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  if f not in ('all','used','unused') or c not in ('all','tray','duct','etc')
     or pt not in ('','C/T','M/T','CABLE TRAY','C/D','P/D','CABLE DUCT','PERFORATED')
     or m not in ('','GI','GI+분체','HR','HR+분체','H.D.G','P/M','기타') then raise exception '잘못된 요청입니다.'; end if;
  -- ? = 아무 글자(여러 글자도 됨). 예: 2HSB40*40*?H2.0 → 2HSB40*40*1.5H2.0, 2HSB40*40*2.0H2.0 …
  w := array(select '%'||replace(replace(replace(replace(lower(x), chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_'), '?', '%')||'%'
               from regexp_split_to_table(q, '\s+') x where x <> '' limit 5);
  for i in 1..coalesce(array_length(w,1),0) loop
    base := base || format(' and (lower(p.prod_cd) like $1[%s] or p.prod_des ilike $1[%s] or p.size_des ilike $1[%s])', i, i, i);
  end loop;
  if f = 'used' then base := base || ' and s.active';
  elsif f = 'unused' then base := base || ' and (s.id is null or not s.active)';
  end if;
  -- 대분류·세부·재질 조건(목록과 합계에만. groups는 이 조건 없이 세서 탭·칩 숫자로 씀)
  if pt <> '' then sel := sel || format(' and %s = %L', part_x, pt);
  elsif c = 'tray' then sel := sel || format(' and %s in (''C/T'',''M/T'',''CABLE TRAY'')', part_x);
  elsif c = 'duct' then sel := sel || format(' and %s in (''C/D'',''P/D'',''CABLE DUCT'',''PERFORATED'')', part_x);
  elsif c = 'etc' then sel := sel || format(' and %s is null', part_x);
  end if;
  if m <> '' then sel := sel || format(' and %s = %L', mat_x, m); end if;

  if p_counts then
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''p'', g.pt, ''m'', g.mt, ''n'', g.n)), ''[]''::jsonb)'
         || ' from (select %s pt, %s mt, count(*) n', part_x, mat_x) || base || ' group by 1, 2) g'
      using w into v_groups;
    select coalesce(sum((e->>'n')::bigint),0) into v_total from jsonb_array_elements(v_groups) e
     where (case when pt <> '' then e->>'p' = pt
                 when c = 'tray' then e->>'p' in ('C/T','M/T','CABLE TRAY')
                 when c = 'duct' then e->>'p' in ('C/D','P/D','CABLE DUCT','PERFORATED')
                 when c = 'etc' then e->>'p' is null
                 else true end)
       and (m = '' or e->>'m' = m);
  else
    execute 'select count(*)' || base || sel using w into v_total;
  end if;
  execute 'select coalesce(jsonb_agg(jsonb_build_object(''prod_cd'', r.prod_cd, ''prod_des'', r.prod_des, ''size_des'', r.size_des, ''unit'', r.unit,'
       || ' ''stock_id'', r.sid, ''active'', coalesce(r.active,false), ''kind'', r.kind, ''stock_unit'', r.sunit, ''safety_qty'', r.safety_qty, ''note'', r.note,'
       || ' ''part'', r.pt, ''mat'', r.mt,'
       || ' ''on_hand'', case when r.sid is null then null else (select coalesce(sum(m.qty),0) from public.mes_stock_moves m where m.item_id = r.sid) end) order by r.prod_cd), ''[]''::jsonb)'
       || format(' from (select p.prod_cd, p.prod_des, p.size_des, p.unit, s.id sid, s.active, s.kind, s.unit sunit, s.safety_qty, s.note, %s pt, %s mt', part_x, mat_x)
       || base || sel || ' order by p.prod_cd limit $2 offset $3) r'
    using w, lim, off into v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows, 'groups', v_groups);
end;
$$;

revoke all on function public.list_mes_stock_products(text, text, integer, integer, text, text, text, boolean) from public, anon;
grant execute on function public.list_mes_stock_products(text, text, integer, integer, text, text, text, boolean) to authenticated;
