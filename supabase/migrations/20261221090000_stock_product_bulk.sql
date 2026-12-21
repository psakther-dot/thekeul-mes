-- 품목관리: 재고 사용 여러 품목 한 번에 켜기/끄기(2026-12-21 사용자 요청 "하나씩 클릭하려니 힘들다")
-- 품목 하나씩은 기존 set_mes_stock_product 그대로 쓰고, 이 함수는 그것을 품목마다 불러 결과를 모아 돌려준다.
-- p_unit: 이카운트 단위가 M·EA·SET가 아닌 품목에만 쓰는 재고 단위. 비우면 그 품목은 건너뛴다(나머지는 진행).
-- 한 품목이 안 돼도 나머지는 처리한다. 결과: {"done":처리 수, "skipped":[{"code","reason"}]}
-- 기존 표·함수는 바꾸지 않는다.

create or replace function public.set_mes_stock_products(p_codes text[], p_on boolean, p_unit text default null) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c text;
  pu text;
  u text;
  n integer := 0;
  skipped jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.can_plan_work() then raise exception '재고 품목을 바꿀 권한이 없습니다.'; end if;
  if p_codes is null or cardinality(p_codes) not between 1 and 2000 then raise exception '품목을 고르세요(한 번에 2000개까지).'; end if;
  if nullif(btrim(coalesce(p_unit,'')),'') is not null and upper(btrim(p_unit)) not in ('M','EA','SET') then raise exception '재고 단위는 M·EA·SET 중에서 고르세요.'; end if;
  for c in select distinct btrim(x) from unnest(p_codes) x where btrim(coalesce(x,'')) <> '' order by 1 loop
    select upper(btrim(coalesce(p.unit,''))) into pu from public.ecount_products p where p.prod_cd = c;
    if not found then skipped := skipped || jsonb_build_object('code', c, 'reason', '이카운트 품목 목록에 없음'); continue; end if;
    u := case when pu in ('M','EA','SET') then null else nullif(upper(btrim(coalesce(p_unit,''))),'') end;
    if coalesce(p_on,false) and u is null and coalesce(pu,'') not in ('M','EA','SET')
       and not exists(select from public.mes_stock_items s where s.item_code = c) then
      skipped := skipped || jsonb_build_object('code', c, 'reason', '단위를 고르지 않음(이카운트 단위 '||coalesce(nullif(pu,''),'없음')||')');
      continue;
    end if;
    begin
      perform public.set_mes_stock_product(c, coalesce(p_on,false), u);
      n := n + 1;
    exception when others then
      skipped := skipped || jsonb_build_object('code', c, 'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('done', n, 'skipped', skipped);
end;
$$;

revoke all on function public.set_mes_stock_products(text[], boolean, text) from public, anon;
grant execute on function public.set_mes_stock_products(text[], boolean, text) to authenticated;
notify pgrst, 'reload schema';
