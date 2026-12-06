-- 생산관리(production) 권한 추가
-- 생산관리: 모든 공정(절단·절곡·용접·도금·도장·포밍)의 생산실적 등록·수정 가능.
--           영업 기능(주문서 입력·출고 변경 등)과 관리자 기능은 없음. 담당 공정(stage)은 비워 둔다.

-- 1) profiles.role에 'production' 허용
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['admin'::text, 'sales'::text, 'production'::text, 'worker'::text]));

-- 2) 공정 실적 쓰기 권한: 관리자·생산관리는 모든 공정, 작업자는 담당 공정만
create or replace function public.can_write_stage(s text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
 select exists(select 1 from public.profiles where user_id=(select auth.uid()) and (role in ('admin','production') or (role='worker' and stage=s)))
$$;
