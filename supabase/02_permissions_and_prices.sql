-- 더클이엔지 MES: 전 직원 운영정보 조회 / 영업부·관리자만 금액 접근
-- 기존 수주·생산실적 데이터는 변경하지 않습니다.
-- Supabase SQL Editor에서 관리자 권한으로 실행하세요.
begin;

-- 기존 운영 테이블의 RLS가 활성화되어 있는지 확인/유지
alter table public.profiles enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.line_stages enable row level security;
alter table public.production_entries enable row level security;

-- 기존 public.can_read() 및 조회 정책을 그대로 사용합니다.
-- can_read()는 profiles에 등록된 모든 로그인 사용자에게 조회를 허용합니다.
-- 프로필에는 role=admin/sales/worker가 이미 정의되어 있습니다.

-- 금액은 운영 테이블과 물리적으로 분리합니다.
create table if not exists public.line_prices (
  line_id uuid primary key references public.order_lines(id) on delete cascade,
  unit_price numeric(16,2) check (unit_price is null or unit_price >= 0),
  amount numeric(18,2) check (amount is null or amount >= 0),
  currency text not null default 'KRW',
  updated_at timestamptz not null default now()
);

create or replace function public.can_read_prices()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin','sales')
  );
$$;

revoke all on function public.can_read_prices() from public, anon;
grant execute on function public.can_read_prices() to authenticated;

alter table public.line_prices enable row level security;
-- 정책 중복 실행에 안전하도록 별도 이름 사용
 drop policy if exists line_prices_sales_select on public.line_prices;
 drop policy if exists line_prices_sales_insert on public.line_prices;
 drop policy if exists line_prices_sales_update on public.line_prices;
 drop policy if exists line_prices_admin_delete on public.line_prices;
create policy line_prices_sales_select on public.line_prices
 for select to authenticated using (public.can_read_prices());
create policy line_prices_sales_insert on public.line_prices
 for insert to authenticated with check (public.can_read_prices());
create policy line_prices_sales_update on public.line_prices
 for update to authenticated using (public.can_read_prices()) with check (public.can_read_prices());
create policy line_prices_admin_delete on public.line_prices
 for delete to authenticated using (public.is_admin());

revoke all on public.line_prices from public, anon;
grant select, insert, update, delete on public.line_prices to authenticated;

-- 기존 운영 테이블의 조회 권한을 로그인 직원에게 부여
-- 실제 행 접근은 기존 RLS 정책(can_read)에 따라 제한됩니다.
grant usage on schema public to authenticated;
grant select on public.orders, public.order_lines, public.line_stages, public.production_entries to authenticated;
grant select on public.profiles to authenticated;

commit;

-- 확인용: 금액 테이블은 아직 비어 있으며 기존 수주 금액을 임의 생성하지 않습니다.
select '금액 보안 테이블 준비 완료' as result;
