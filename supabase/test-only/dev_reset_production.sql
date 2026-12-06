-- ⚠ 테스트 DB(thekeul-mes-test) 전용. 운영 DB에는 절대 적용하지 않는다. (migrations 폴더에 두지 않는 이유)
-- 개발 서버의 관리자 화면 "테스트: 생산 초기화" 버튼이 호출한다.
-- 지우는 것: 생산 실적(등록·수정 이력), 출고요청 목록(품목·추가·상태이력·삭제기록), 발주서 출고상태 이력 + 출고완료 표시를 진행중으로.
-- 남기는 것: 발주서·품목·공정 구성, 생산 승인, 거래처·품목 기준정보, 계정, 재고 이동.
-- 안전장치: 관리자만 실행 / 테스트 관리자 계정(admin@local.test)이 있는 DB에서만 동작 / p_confirm=false면 개수만 보여주고 지우지 않음.

create or replace function public.dev_reset_production(p_confirm boolean default false) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where user_id=auth.uid() and role='admin') then
    raise exception '관리자만 초기화할 수 있습니다.';
  end if;
  if not exists(select 1 from auth.users where email='admin@local.test') then
    raise exception '테스트 DB에서만 사용할 수 있습니다.';
  end if;

  r := jsonb_build_object(
    'production_entries', (select count(*) from public.production_entries),
    'production_corrections', (select count(*) from public.production_corrections),
    'dispatch_requests', (select count(*) from public.dispatch_requests),
    'dispatch_request_items', (select count(*) from public.dispatch_request_items),
    'shipped_orders', (select count(*) from public.orders where shipment_status<>'in_progress')
  );
  if not p_confirm then
    return r || jsonb_build_object('dry_run', true);
  end if;

  delete from public.production_corrections where true;
  delete from public.production_entries where true;
  delete from public.dispatch_status_history where true;
  delete from public.dispatch_request_additions where true;
  delete from public.dispatch_request_items where true;
  delete from public.dispatch_requests where true;
  delete from public.dispatch_request_deletion_audit where true;
  delete from public.order_shipment_status_history where true;
  update public.orders set shipment_status='in_progress' where shipment_status<>'in_progress';

  return r || jsonb_build_object('dry_run', false);
end;
$$;

revoke all on function public.dev_reset_production(boolean) from public, anon;
grant execute on function public.dev_reset_production(boolean) to authenticated;
