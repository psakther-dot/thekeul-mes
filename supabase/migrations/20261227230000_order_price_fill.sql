-- 이미 등록한 발주서에 단가만 넣기(2026-12-27 사용자: 단가를 이카운트에 나중에 넣으면 MES에 어떻게 불러오나)
-- 단가 칸이 있는 이카운트 주문서 PDF를 발주서 등록에 다시 넣으면, 주문NO로 전에 등록한 발주서를 찾아 단가(와 전표 번호)만 채운다.
-- 수량·납기·작업지시·완료 체크는 바꾸지 않는다. 품목·규격·수량이 다른 줄은 넣지 않고 알려 준다.
-- 20261227210000_sales_handoff 뒤에 적용. 두 번 실행해도 안전하다.

-- 등록된 주문서 원본(mes_sales_orders)은 이카운트 전송 완료로 잠겨 있어 못 고친다 → 단가를 여기에 따로 두고,
-- 작업지시를 내릴 때(취소했다 다시 내릴 때도) line_prices로 옮긴다
create table if not exists public.mes_order_prices (
  sales_order_id uuid primary key references public.mes_sales_orders(id) on delete cascade,
  prices jsonb not null default '{}'::jsonb,   -- {"줄 번호": 단가}
  slip_date date, slip_no integer check (slip_no between 1 and 99999),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.mes_order_prices enable row level security;
revoke all on public.mes_order_prices from public, anon, authenticated;

create or replace function public.apply_mes_order_prices() returns trigger
    language plpgsql security definer set search_path to ''
    as $$
begin
  insert into public.line_prices(line_id, unit_price, amount)
  select l.id, (p.prices->>l.line_no::text)::numeric, round(l.order_qty * (p.prices->>l.line_no::text)::numeric)
    from public.mes_order_prices p join public.order_lines l on l.order_id = new.production_order_id
   where p.sales_order_id = new.sales_order_id and p.prices ? l.line_no::text
  on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
  return new;
end;
$$;
drop trigger if exists mes_order_prices_apply on public.mes_production_approvals;
create trigger mes_order_prices_apply after insert on public.mes_production_approvals for each row execute function public.apply_mes_order_prices();

-- p_apply = false: 맞춰 보기만, true: 넣기. 예전 단가는 돌려주지 않는다(금액 보기 권한이 없는 사람도 등록은 하므로 건수만)
create or replace function public.fill_mes_order_prices(p_header jsonb, p_lines jsonb, p_apply boolean) returns jsonb
    language plpgsql security definer set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); v_sales uuid; v_work uuid; v_po text; v_json jsonb; v_slip integer; v_date date;
  v_new jsonb := '{}'::jsonb; diffs jsonb := '[]'::jsonb; used integer[] := '{}'; item jsonb; i integer; m record; v_price numeric; v_qty numeric;
  n_fill integer := 0; n_change integer := 0; n_same integer := 0; n_blank integer := 0; n_total integer;
begin
  if actor is null or not public.has_mes_perm('order.create') then raise exception '발주서 등록 권한이 없습니다.'; end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or p_apply is null then raise exception '잘못된 요청입니다.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 1000 then raise exception '품목이 없습니다.'; end if;
  select s.id, s.order_no, s.lines, a.production_order_id into v_sales, v_po, v_json, v_work
    from public.mes_ecount_imports e join public.mes_sales_orders s on s.id = e.sales_order_id
    left join public.mes_production_approvals a on a.sales_order_id = s.id
   where e.ecount_no = btrim(coalesce(p_header->>'number','')) limit 1;
  if not found then raise exception '전에 등록한 발주서를 찾지 못했습니다.'; end if;
  if btrim(coalesce(p_header->>'po','')) not in ('', v_po) then raise exception '발주번호가 다릅니다(MES %, PDF %).', v_po, p_header->>'po'; end if;
  if p_apply then perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order-price:'||v_sales::text, 0)); end if;

  drop table if exists pg_temp.mes_price_cur;
  create temp table mes_price_cur on commit drop as
    select l.line_no as no, l.id as line_id, l.item_name as name, coalesce(l.spec,'') as spec, l.order_qty as qty, coalesce(p.unit_price,0) as price
      from public.order_lines l left join public.line_prices p on p.line_id = l.id where v_work is not null and l.order_id = v_work
    union all
    select x.n::integer, null::uuid, x.v->>'name', coalesce(x.v->>'spec',''), (x.v->>'qty')::numeric,
           coalesce((select (o.prices->>x.n::text)::numeric from public.mes_order_prices o where o.sales_order_id = v_sales), nullif(x.v->>'price','')::numeric, 0)
      from jsonb_array_elements(v_json) with ordinality x(v, n) where v_work is null;
  select count(*) into n_total from pg_temp.mes_price_cur;

  for i in 1..jsonb_array_length(p_lines) loop
    item := p_lines->(i-1);
    begin
      v_qty := nullif(replace(btrim(coalesce(item->>'qty','')),',',''),'')::numeric;
      v_price := nullif(replace(btrim(coalesce(item->>'price','')),',',''),'')::numeric;
    exception when others then raise exception '%번 품목: 수량·단가는 숫자여야 합니다.', i; end;
    if v_price < 0 or v_price >= 1000000000000 then raise exception '%번 품목: 단가를 확인하세요.', i; end if;
    -- 품목명·규격·수량이 모두 같은 줄. 같은 것이 여러 줄이면 같은 줄 번호를 먼저
    select * into m from pg_temp.mes_price_cur c
     where not c.no = any(used) and c.qty = v_qty
       and upper(regexp_replace(c.name,'\s','','g')) = upper(regexp_replace(coalesce(item->>'name',''),'\s','','g'))
       and upper(regexp_replace(c.spec,'\s','','g')) = upper(regexp_replace(coalesce(item->>'spec',''),'\s','','g'))
     order by (c.no = i) desc, c.no limit 1;
    if not found then
      diffs := diffs || jsonb_build_object('side', 'pdf', 'no', i, 'name', item->>'name', 'spec', item->>'spec', 'qty', item->>'qty');
      continue;
    end if;
    used := used || m.no;
    if coalesce(v_price,0) = 0 then n_blank := n_blank + 1; continue; end if;
    if m.price = v_price then n_same := n_same + 1; continue; end if;
    if m.price = 0 then n_fill := n_fill + 1; else n_change := n_change + 1; end if;
    v_new := v_new || jsonb_build_object(m.no::text, v_price);
  end loop;
  select diffs || coalesce(jsonb_agg(jsonb_build_object('side', 'mes', 'no', c.no, 'name', c.name, 'spec', c.spec, 'qty', trim_scale(c.qty)::text) order by c.no), '[]'::jsonb)
    into diffs from pg_temp.mes_price_cur c where not c.no = any(used);

  if p_header->>'slipNo' ~ '^[1-9]\d{0,4}$' and p_header->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then v_slip := (p_header->>'slipNo')::integer; v_date := (p_header->>'date')::date; end if;
  if p_apply then
    insert into public.mes_order_prices(sales_order_id, prices, slip_date, slip_no, updated_by) values (v_sales, v_new, v_date, v_slip, actor)
    on conflict (sales_order_id) do update set prices = public.mes_order_prices.prices || excluded.prices,
      slip_date = coalesce(excluded.slip_date, public.mes_order_prices.slip_date), slip_no = coalesce(excluded.slip_no, public.mes_order_prices.slip_no), updated_by = actor, updated_at = now();
    insert into public.line_prices(line_id, unit_price, amount)
    select c.line_id, (v_new->>c.no::text)::numeric, round(c.qty * (v_new->>c.no::text)::numeric) from pg_temp.mes_price_cur c where c.line_id is not null and v_new ? c.no::text
    on conflict (line_id) do update set unit_price = excluded.unit_price, amount = excluded.amount;
  end if;
  return jsonb_build_object('order_no', v_po, 'total', n_total, 'fill', n_fill, 'change', n_change, 'same', n_same, 'blank', n_blank, 'diffs', diffs, 'slip', v_slip is not null);
end;
$$;

revoke all on function public.apply_mes_order_prices(), public.fill_mes_order_prices(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.fill_mes_order_prices(jsonb, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
