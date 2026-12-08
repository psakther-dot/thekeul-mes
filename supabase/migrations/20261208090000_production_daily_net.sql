-- 생산일보: 실적 취소를 따로 보여주지 않고, 등록한 사람의 최종 결과(등록 − 취소)만 돌려준다.
-- 취소는 같은 품목·공정에서 그 취소보다 먼저 등록된 실적 중 가장 최근 것부터 차감한다(오기입은 보통 방금 등록한 것).
-- 다 취소된 등록은 빠진다. 날짜·작업자는 원래 등록 기준. 취소 기록(production_corrections) 자체는 그대로 남는다.
-- 반환 모양은 20261206190000_production_daily.sql과 같음(kind는 항상 'entry', qty는 차감 후 수량). 읽기 전용.

create or replace function public.list_production_daily(p_from date, p_to date) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
  t_from timestamptz;
  t_to timestamptz;
  net jsonb := '{}'::jsonb;
  cur_key text := null;
  ids uuid[] := '{}';
  qs numeric[] := '{}';
  ev record;
  rem numeric;
  cut numeric;
  i int;
begin
  if auth.uid() is null or not public.can_read() then raise exception '생산일보 조회 권한이 없습니다.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception '조회 기간을 확인하세요.'; end if;
  if p_to - p_from > 62 then raise exception '조회 기간은 최대 2개월입니다.'; end if;
  t_from := (p_from::timestamp) at time zone 'Asia/Seoul';
  t_to := ((p_to + 1)::timestamp) at time zone 'Asia/Seoul';

  -- 기간 안에 등록이 있고 취소 기록도 있는 품목·공정만 시간순으로 다시 계산한다.
  for ev in
    select x.line_id, x.stage, x.kind, x.id, x.qty
    from (
      select e.line_id, e.stage, 'entry'::text as kind, e.id, e.qty, e.created_at as at from public.production_entries e
      union all
      select c.line_id, c.stage, 'correction', c.id, c.qty, c.created_at from public.production_corrections c
    ) x
    where exists (select 1 from public.production_corrections c2 where c2.line_id = x.line_id and c2.stage = x.stage)
      and exists (select 1 from public.production_entries e2 where e2.line_id = x.line_id and e2.stage = x.stage
                    and e2.created_at >= t_from and e2.created_at < t_to)
    order by x.line_id, x.stage, x.at, (x.kind = 'correction'), x.id
  loop
    if cur_key is distinct from ev.line_id::text || '|' || ev.stage then
      for i in 1 .. coalesce(array_length(ids, 1), 0) loop
        net := net || jsonb_build_object(ids[i]::text, qs[i]);
      end loop;
      cur_key := ev.line_id::text || '|' || ev.stage;
      ids := '{}'; qs := '{}';
    end if;
    if ev.kind = 'entry' then
      ids := ids || ev.id; qs := qs || ev.qty;
    else
      rem := ev.qty;
      i := array_length(ids, 1);
      while rem > 0 and i is not null and i >= 1 loop
        if qs[i] > 0 then
          cut := least(qs[i], rem);
          qs[i] := qs[i] - cut;
          rem := rem - cut;
        end if;
        i := i - 1;
      end loop;
    end if;
  end loop;
  for i in 1 .. coalesce(array_length(ids, 1), 0) loop
    net := net || jsonb_build_object(ids[i]::text, qs[i]);
  end loop;

  select coalesce(jsonb_agg(row_data order by at), '[]'::jsonb) into result
  from (
    select x.at, jsonb_build_object(
      'kind', 'entry', 'id', x.id, 'at', x.at, 'stage', x.stage, 'qty', x.qty, 'reason', null,
      'worker', coalesce(nullif(p.display_name,''), '이름 없음'),
      'order_id', o.id, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'line_no', l.line_no, 'item_name', l.item_name, 'spec', l.spec, 'unit', l.production_unit
    ) as row_data
    from (
      select e.id, e.created_at as at, e.stage, coalesce((net ->> e.id::text)::numeric, e.qty) as qty, e.line_id, e.created_by
        from public.production_entries e where e.created_at >= t_from and e.created_at < t_to
    ) x
    join public.order_lines l on l.id = x.line_id
    join public.orders o on o.id = l.order_id
    left join public.profiles p on p.user_id = x.created_by
    where x.qty > 0
  ) q;
  return result;
end;
$$;

revoke all on function public.list_production_daily(date, date) from public, anon;
grant execute on function public.list_production_daily(date, date) to authenticated;
