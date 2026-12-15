-- 왼쪽 메뉴 순서(2026-12-15, 사용자 요청: 관리자 모드에서 왼쪽 메뉴 순서를 바꿀 수 있게)
-- 관리자가 정한 순서를 모든 PC·모든 계정이 같이 쓴다. 읽기: 로그인한 모두, 바꾸기: 관리자만(함수로만).
-- 기존 표·데이터는 건드리지 않는다. 값은 메뉴 이름(id) 목록, 예: ["insights","lookup","work"]

create table if not exists public.mes_ui_settings (
    key text primary key,
    value jsonb not null,
    updated_by uuid references auth.users(id),
    updated_at timestamp with time zone not null default now()
);
alter table public.mes_ui_settings enable row level security;
drop policy if exists mes_ui_settings_read on public.mes_ui_settings;
create policy mes_ui_settings_read on public.mes_ui_settings for select to authenticated using (true);
revoke all on public.mes_ui_settings from anon, authenticated;
grant select on public.mes_ui_settings to authenticated;

-- 메뉴 순서 저장. p_order 가 null 이면 기본 순서로 되돌림(설정 삭제)
create or replace function public.set_mes_nav_order(p_order text[]) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not public.is_admin() then raise exception '메뉴 순서를 바꿀 권한이 없습니다(관리자만).'; end if;
  if p_order is null then
    delete from public.mes_ui_settings where key = 'nav_order';
    return;
  end if;
  if cardinality(p_order) not between 1 and 50 then raise exception '메뉴 목록이 올바르지 않습니다.'; end if;
  insert into public.mes_ui_settings(key, value, updated_by, updated_at)
  values ('nav_order', to_jsonb(p_order), actor, now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.set_mes_nav_order(text[]) from public, anon;
grant execute on function public.set_mes_nav_order(text[]) to authenticated;
