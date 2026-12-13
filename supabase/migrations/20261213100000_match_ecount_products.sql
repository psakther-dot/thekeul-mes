-- 발주서 등록: 캡처 글자 인식(OCR)으로 읽은 품목을 이카운트 품목 목록(ecount_products)과 맞춰 보기
-- 글자 인식은 품목코드의 점이 빠지거나(CDB4.5 → CDB45) 비슷한 글자로 읽는(I4 → K, 0 → O) 경우가 있다.
-- 줄마다 읽은 품목코드·품목명·규격을 받아, 비슷한 품목 후보를 돌려준다(최종 선택은 화면에서).
-- 읽기 전용(조회만). 권한: 품목 목록을 읽을 수 있는 로그인 사용자(ecount_products 읽기 정책과 같음).
-- p_items: [{code, name, spec}] (최대 200줄)
-- 반환: [{i(줄 번호, 0부터), cands:[{prod_cd, prod_des, size_des, unit, code_sim, name_sim, spec_sim}]}]
--   후보: 품목코드가 똑같은 것(있으면 그것만), 코드가 비슷한 것(글자 조각 비교), 점을 빼면 같은 것, 품목명·규격이 같은 것, (코드가 없으면) 품목명이 같거나 비슷한 것. 줄마다 최대 12개(코드가 없으면 30개).

create or replace function public.match_ecount_products(p_items jsonb) returns jsonb
    language plpgsql
    set search_path to ''
    as $$
declare
  res jsonb := '[]'::jsonb;
  item jsonb;
  i integer := -1;
  c text;
  n text;
  s text;
  nq text;  -- 품목명에서 띄어쓰기를 뺀 것(PDF의 "ELBO W (O UT)" 같은 가짜 띄어쓰기에 흔들리지 않게 비교)
  cands jsonb;
  exact boolean;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.'; end if;
  -- 비슷한 코드 기준(글자 조각 일치율)을 기본 0.3에서 0.2로 낮춘다(이 요청 안에서만).
  perform pg_catalog.set_config('pg_trgm.similarity_threshold', '0.2', true);
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 200 then raise exception '잘못된 요청입니다.'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    i := i + 1;
    c := lower(left(regexp_replace(coalesce(item->>'code',''), '\s', '', 'g'), 40));
    n := left(btrim(coalesce(item->>'name','')), 100);
    s := left(btrim(coalesce(item->>'spec','')), 100);
    if c = '' and n = '' then continue; end if;
    nq := replace(n, ' ', '');
    -- 코드가 똑같은 품목이 있으면 그것만 후보로(비슷한 코드 찾기는 느려서 건너뜀)
    exact := c <> '' and exists(select 1 from public.ecount_products p where lower(p.prod_cd) = c);
    with hit as (
      -- 1) 코드가 똑같은 것
      (select p.id from public.ecount_products p where c <> '' and lower(p.prod_cd) = c limit 3)
      union
      -- 2) 코드가 비슷한 것(글자 조각 비교, 색인 사용)
      (select p.id from public.ecount_products p
        where not exact and length(c) >= 3 and lower(p.prod_cd) operator(public.%) c
        order by public.similarity(lower(p.prod_cd), c) desc limit 30)
      union
      -- 2-1) 점을 빼면 코드가 같은 것(글자 인식이 점을 자주 놓친다). 앞 3글자로 범위를 좁혀 빠르게.
      (select p.id from public.ecount_products p
        where not exact and length(c) >= 4 and position('.' in left(c,3)) = 0
          and lower(p.prod_cd) like replace(replace(replace(left(c,3),'\','\\'),'%','\%'),'_','\_') || '%'
          and replace(lower(p.prod_cd), '.', '') = replace(c, '.', '') limit 5)
      union
      -- 3) 품목명과 규격이 모두 같은 것(코드를 크게 잘못 읽었을 때)
      (select p.id from public.ecount_products p
        where not exact and n <> '' and s <> '' and p.prod_des = n and p.size_des = s limit 10)
      union
      -- 4) 코드 없이 품목명만 있을 때(주문서 PDF에는 품목코드가 없다): 품목명이 같은 것
      (select p.id from public.ecount_products p
        where c = '' and n <> '' and p.prod_des = n limit 10)
      union
      -- 4-1) 코드 없이 품목명만 있을 때: 품목명이 비슷한 것(앞 8글자 같음)(주문서에서 색상 등 이름을 바꿔 쓴 경우 → 화면에서 후보로만)
      (select p.id from public.ecount_products p
        --      전체를 비슷한 글자로 찾으면 너무 느려서(41만 개) 앞 8글자가 같은 품목 안에서만 고른다
        where c = '' and length(n) >= 8
          and p.prod_des like replace(replace(replace(left(n,8),'\','\\'),'%','\%'),'_','\_') || '%'
        order by public.similarity(replace(p.prod_des,' ',''), nq) + public.similarity(coalesce(p.size_des,''), s) * 1.5 desc limit 60)
    )
    select coalesce(jsonb_agg(x order by x.score desc), '[]'::jsonb) into cands from (
      select p.prod_cd, p.prod_des, p.size_des, p.unit,
             round(public.similarity(lower(p.prod_cd), c)::numeric, 3) as code_sim,
             round(public.similarity(replace(coalesce(p.prod_des,''),' ',''), nq)::numeric, 3) as name_sim,
             round(public.similarity(coalesce(p.size_des,''), s)::numeric, 3) as spec_sim,
             public.similarity(lower(p.prod_cd), c) * 2 + public.similarity(replace(coalesce(p.prod_des,''),' ',''), nq) + public.similarity(coalesce(p.size_des,''), s)
               + case when replace(lower(p.prod_cd), '.', '') = replace(c, '.', '') then 1 else 0 end as score
        from public.ecount_products p join hit on hit.id = p.id
       order by score desc limit (case when c = '' then 30 else 12 end)  -- 코드 없을 때는 화면에서 규격·두께·글자 차이로 다시 고르도록 넉넉히
    ) x;
    res := res || jsonb_build_array(jsonb_build_object('i', i, 'cands', (select coalesce(jsonb_agg(e - 'score'), '[]'::jsonb) from jsonb_array_elements(cands) e)));
  end loop;
  return res;
end;
$$;

revoke all on function public.match_ecount_products(jsonb) from public, anon;
grant execute on function public.match_ecount_products(jsonb) to authenticated;
