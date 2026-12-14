-- 공정 없음 품목(구매품·재고·외주·사급) 출고 준비 확인(2026-12-14).
-- 공정이 없는 품목은 생산 실적이 없어 "준비됨"을 알 수 없으므로, 출하 담당자(dispatch_handlers)나 관리자가 직접 확인한다.
-- 확인 = 품목 전체 단위(수량 없음), 누가·언제 남김. 확인 취소 가능(행 삭제).
-- 출고요청을 막지는 않는다(화면에서 경고만). 기존 표·데이터 변경 없음.

create table if not exists public.mes_line_ready (
  line_id uuid primary key references public.order_lines(id) on delete cascade,
  ready_at timestamptz not null default now(),
  ready_by uuid not null
);
alter table public.mes_line_ready enable row level security;
drop policy if exists mes_line_ready_read on public.mes_line_ready;
create policy mes_line_ready_read on public.mes_line_ready for select to authenticated using (true);
revoke all on public.mes_line_ready from anon;
revoke insert, update, delete on public.mes_line_ready from authenticated;
grant select on public.mes_line_ready to authenticated;

-- 준비 확인 목록(확인한 사람 이름 포함). 로그인 계정 전부 읽기 가능.
create or replace function public.list_mes_line_ready() returns table(line_id uuid, ready_at timestamptz, ready_by_name text)
    language sql stable security definer
    set search_path to ''
    as $$
  select r.line_id, r.ready_at, coalesce(nullif(p.display_name,''), '이름 없음')
    from public.mes_line_ready r
    left join public.profiles p on p.user_id = r.ready_by
   where auth.uid() is not null;
$$;

-- 준비 확인/취소. 출하 담당자·관리자만, 공정 없는 품목만.
create or replace function public.set_mes_line_ready(p_line_id uuid, p_ready boolean) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not (public.is_admin() or exists(select 1 from public.dispatch_handlers h where h.user_id = actor)) then
    raise exception '출하 담당자나 관리자만 준비 확인을 할 수 있습니다.';
  end if;
  perform 1 from public.order_lines where id = p_line_id for update;
  if not found then raise exception '품목을 찾을 수 없습니다.'; end if;
  if exists(select 1 from public.line_stages s where s.line_id = p_line_id) then
    raise exception '공정이 있는 품목은 생산 실적으로 준비 상태가 정해집니다.';
  end if;
  if coalesce(p_ready, false) then
    insert into public.mes_line_ready(line_id, ready_at, ready_by) values (p_line_id, now(), actor)
      on conflict (line_id) do update set ready_at = excluded.ready_at, ready_by = excluded.ready_by;
  else
    delete from public.mes_line_ready where line_id = p_line_id;
  end if;
end;
$$;

revoke all on function public.list_mes_line_ready() from public, anon;
revoke all on function public.set_mes_line_ready(uuid, boolean) from public, anon;
grant execute on function public.list_mes_line_ready() to authenticated;
grant execute on function public.set_mes_line_ready(uuid, boolean) to authenticated;
