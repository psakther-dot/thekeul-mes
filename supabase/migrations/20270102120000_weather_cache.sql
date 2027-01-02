-- 공장 날씨(2027-01-02 사용자 요청, 시안 dashboard-weather A). 20270102090000_company_seal 뒤에 적용
-- 서버 함수 supabase/functions/mes-weather가 기상청에서 받은 날씨를 여기에 담아 두고 모두가 같이 본다. 직원은 표를 직접 읽거나 고치지 못한다.
-- 공장 위치(기상청 격자)는 mes_ui_settings 'weather_place' {"name":"공장","nx":55,"ny":127} — 저장소에 주소를 남기지 않으려고 값은 DB에만 넣는다.
create table if not exists public.mes_weather_cache (
  place text primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now());
alter table public.mes_weather_cache enable row level security;
revoke all on public.mes_weather_cache from public, anon, authenticated;
grant select, insert, update on public.mes_weather_cache to service_role;
grant select on public.mes_ui_settings to service_role;
notify pgrst, 'reload schema';
