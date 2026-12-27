-- 작업지시를 내릴 때 발주서 머리 정보가 빠지지 않게(2026-12-27 사용자 요청)
-- 원인: instruct_mes_work_order가 orders.special_note(특이사항)에 빈칸을 넣고 있었다(비고·현장주소·운임은 정상).
-- 작업지시 함수가 두 개(instruct_mes_work_order, approve_mes_sales_production)이고 앞으로 다시 쓰일 수 있으므로,
-- 함수마다 고치지 않고 두 함수가 모두 지나는 mes_production_approvals 저장 직전에 원본(mes_sales_orders.header)에서 빈칸만 채운다.
--  * 이미 값이 있으면 그대로 둔다(생산 승인 화면에서 관리자가 고쳐 쓴 특이사항 등)
--  * BEFORE INSERT: 아직 "작업지시된 발주서"가 아니어서 orders 수정 잠금에 걸리지 않는다

create or replace function public.mes_instruct_keep_header() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  h jsonb;
begin
  select header into h from public.mes_sales_orders where id=new.sales_order_id;
  if h is null then return new; end if;
  update public.orders o set
    special_note     = coalesce(nullif(btrim(o.special_note),''),     h->>'special', ''),
    order_remark     = coalesce(nullif(btrim(o.order_remark),''),     h->>'remark'),
    site_address     = coalesce(nullif(btrim(o.site_address),''),     h->>'address'),
    freight_terms    = coalesce(nullif(btrim(o.freight_terms),''),    h->>'freight'),
    customer_contact = coalesce(nullif(btrim(o.customer_contact),''), h->>'customerContact'),
    our_contact      = coalesce(nullif(btrim(o.our_contact),''),      h->>'ourContact')
  where o.id=new.production_order_id
    and ((coalesce(btrim(o.special_note),'')=''     and coalesce(btrim(h->>'special'),'')<>'')
      or (coalesce(btrim(o.order_remark),'')=''     and coalesce(btrim(h->>'remark'),'')<>'')
      or (coalesce(btrim(o.site_address),'')=''     and coalesce(btrim(h->>'address'),'')<>'')
      or (coalesce(btrim(o.freight_terms),'')=''    and coalesce(btrim(h->>'freight'),'')<>'')
      or (coalesce(btrim(o.customer_contact),'')='' and coalesce(btrim(h->>'customerContact'),'')<>'')
      or (coalesce(btrim(o.our_contact),'')=''      and coalesce(btrim(h->>'ourContact'),'')<>''));
  return new;
end;
$$;
revoke all on function public.mes_instruct_keep_header() from public, anon, authenticated;

drop trigger if exists mes_instruct_keep_header on public.mes_production_approvals;
create trigger mes_instruct_keep_header before insert on public.mes_production_approvals
  for each row execute function public.mes_instruct_keep_header();
