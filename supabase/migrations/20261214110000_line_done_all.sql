-- 개발 방향 변경(2026-12-14): 공정 등록 폐지. 품목 완료는 작업지시서에서 출하팀(dispatch_handlers)·관리자가 체크한다.
-- 20261214100000_line_ready의 "준비 확인"을 모든 품목(공정이 있던 예전 품목 포함)의 "완료 체크"로 넓힌다.
-- 1) set_mes_line_ready: 공정 있는 품목 거부 조건 제거
-- 2) set_mes_lines_ready: 여러 품목 한 번에 완료/취소(작업지시서 "전체 완료"·"선택 완료")
-- 기존 표·데이터 변경 없음.

create or replace function public.set_mes_line_ready(p_line_id uuid, p_ready boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 완료 체크를 할 수 있습니다.';
  end if;
  perform 1 from public.order_lines where id = p_line_id for update;
  if not found then raise exception '품목을 찾을 수 없습니다.'; end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by) values (p_line_id, now(), actor)
      on conflict (line_id) do update set ready_at = excluded.ready_at, ready_by = excluded.ready_by;
  else
    delete from public.mes_line_ready where line_id = p_line_id;
  end if;
end;
$$;

create or replace function public.set_mes_lines_ready(p_line_ids uuid[], p_ready boolean) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer := 0;
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 완료 체크를 할 수 있습니다.';
  end if;
  if p_line_ids is null or cardinality(p_line_ids) = 0 then return 0; end if;
  if cardinality(p_line_ids) > 2000 then raise exception '한 번에 너무 많은 품목입니다.'; end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by)
      select l.id, now(), actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do nothing;
    get diagnostics n = row_count;
  else
    delete from public.mes_line_ready where line_id = any(p_line_ids);
    get diagnostics n = row_count;
  end if;
  return n;
end;
$$;

revoke all on function public.set_mes_lines_ready(uuid[], boolean) from public, anon;
grant execute on function public.set_mes_lines_ready(uuid[], boolean) to authenticated;
