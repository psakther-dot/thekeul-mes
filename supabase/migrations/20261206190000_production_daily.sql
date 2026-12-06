-- 생산일보: 기간(한국 날짜 기준) 안의 생산 실적 등록·취소 기록을 발주서·품목·작업자 이름과 함께 돌려준다.
-- 읽기 전용. 로그인한 모든 계정(작업자 포함, can_read) 조회 가능.
-- 작업자는 profiles 표에서 다른 사람 이름을 못 읽으므로 이름은 이 함수(security definer)에서만 붙인다. 단가 없음.

create or replace function public.list_production_daily(p_from date, p_to date) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  result jsonb;
  t_from timestamptz;
  t_to timestamptz;
begin
  if auth.uid() is null or not public.can_read() then raise exception '생산일보 조회 권한이 없습니다.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception '조회 기간을 확인하세요.'; end if;
  if p_to - p_from > 62 then raise exception '조회 기간은 최대 2개월입니다.'; end if;
  t_from := (p_from::timestamp) at time zone 'Asia/Seoul';
  t_to := ((p_to + 1)::timestamp) at time zone 'Asia/Seoul';
  select coalesce(jsonb_agg(row_data order by at), '[]'::jsonb) into result
  from (
    select x.at, jsonb_build_object(
      'kind', x.kind, 'id', x.id, 'at', x.at, 'stage', x.stage, 'qty', x.qty, 'reason', x.reason,
      'worker', coalesce(nullif(p.display_name,''), '이름 없음'),
      'order_id', o.id, 'order_no', o.order_no, 'customer', o.customer, 'project', o.project,
      'line_no', l.line_no, 'item_name', l.item_name, 'spec', l.spec, 'unit', l.production_unit
    ) as row_data
    from (
      select 'entry'::text as kind, e.id, e.created_at as at, e.stage, e.qty, null::text as reason, e.line_id, e.created_by
        from public.production_entries e where e.created_at >= t_from and e.created_at < t_to
      union all
      select 'correction', c.id, c.created_at, c.stage, c.qty, c.reason, c.line_id, c.created_by
        from public.production_corrections c where c.created_at >= t_from and c.created_at < t_to
    ) x
    join public.order_lines l on l.id = x.line_id
    join public.orders o on o.id = l.order_id
    left join public.profiles p on p.user_id = x.created_by
  ) q;
  return result;
end;
$$;

revoke all on function public.list_production_daily(date, date) from public, anon;
grant execute on function public.list_production_daily(date, date) to authenticated;
