-- 후처리 관리 헛점 고치기(2026-12-27, 사용자 선택 시안 finish-gaps B)
--   1) 입고 때 불량·분실 수량을 따로 적는다. 그만큼은 "진행중"에서 끝나고 "보낼 품목"에 다시 나온다(불량 = 재작업, 분실 = 새로 제작).
--   2) 후처리 구분에 '도금 + 도장'(both)을 더한다. 도장은 도금에서 정상으로 돌아온 수량만큼만 보낼 수 있다.
--   3) "안 보내도 됨" 기록(mes_finish_skips). 되돌릴 수 있다.
-- 기존 기록은 바꾸지 않는다(칸 추가 기본값 0/false). 함수 이름·인자는 그대로라 예전 화면도 계속 쓸 수 있다.
-- 완료 체크·출고는 막지 않는다(화면에서 알려 주기만 한다).

alter table public.mes_finish_kinds drop constraint if exists mes_finish_kinds_kind_check;
alter table public.mes_finish_kinds add constraint mes_finish_kinds_kind_check check (kind in ('plate','paint','both','none'));

-- 도금을 마친 뒤 이어서 보낸 도장인지(도금 입고를 취소할 때 확인용)
alter table public.mes_finish_shipments add column if not exists after_plate boolean not null default false;

-- qty = 정상으로 받은 수량. 전부 불량·분실이면 0일 수 있다
alter table public.mes_finish_receipts add column if not exists bad numeric not null default 0;
alter table public.mes_finish_receipts add column if not exists lost numeric not null default 0;
alter table public.mes_finish_receipts drop constraint if exists mes_finish_receipts_qty_check;
alter table public.mes_finish_receipts drop constraint if exists mes_finish_receipts_amount_check;
alter table public.mes_finish_receipts add constraint mes_finish_receipts_amount_check check (qty >= 0 and bad >= 0 and lost >= 0 and qty + bad + lost > 0);

-- "안 보내도 됨"
create table if not exists public.mes_finish_skips (
    id uuid primary key default gen_random_uuid(),
    line_id uuid not null references public.order_lines(id) on delete cascade,
    kind text not null check (kind in ('plate','paint')),
    qty numeric not null check (qty > 0),
    created_by uuid not null references auth.users(id),
    created_at timestamp with time zone not null default now(),
    cancelled_by uuid references auth.users(id),
    cancelled_at timestamp with time zone
);
create index if not exists mes_finish_skips_line_idx on public.mes_finish_skips(line_id);
alter table public.mes_finish_skips enable row level security;
revoke all on public.mes_finish_skips from anon, authenticated;

-- 아직 업체에 있는 수량 = 보낸 것 - (정상 + 불량 + 분실)
create or replace function public.mes_finish_left(p_shipment_id uuid) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select s.qty - coalesce((select sum(r.qty+r.bad+r.lost) from public.mes_finish_receipts r where r.shipment_id=s.id and r.cancelled_at is null),0)
  from public.mes_finish_shipments s where s.id=p_shipment_id and s.cancelled_at is null;
$$;

-- 이미 해결된 수량 = 보낸 것 - 불량 - 분실 + 안 보내도 됨. 주문 수량에서 이 값을 뺀 것이 "보낼 수량"
create or replace function public.mes_finish_settled(p_line_id uuid, p_kind text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce((select sum(s.qty) from public.mes_finish_shipments s where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null),0)
       - coalesce((select sum(r.bad+r.lost) from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id
           where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null and r.cancelled_at is null),0)
       + coalesce((select sum(k.qty) from public.mes_finish_skips k where k.line_id=p_line_id and k.kind=p_kind and k.cancelled_at is null),0);
$$;

-- 정상으로 돌아온 수량
create or replace function public.mes_finish_good(p_line_id uuid, p_kind text) returns numeric
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce(sum(r.qty),0) from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id
   where s.line_id=p_line_id and s.kind=p_kind and s.cancelled_at is null and r.cancelled_at is null;
$$;

create or replace function public.set_mes_finish_kind(p_line_ids uuid[], p_kind text) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리 구분을 바꿀 권한이 없습니다.'; end if;
  if p_line_ids is null or cardinality(p_line_ids) not between 1 and 500 then raise exception '품목을 선택하세요.'; end if;
  if p_kind is null then
    delete from public.mes_finish_kinds where line_id = any(p_line_ids);
  else
    if p_kind not in ('plate','paint','both','none') then raise exception '후처리 구분이 올바르지 않습니다.'; end if;
    insert into public.mes_finish_kinds(line_id, kind, set_by)
      select l.id, p_kind, actor from public.order_lines l where l.id = any(p_line_ids)
      on conflict (line_id) do update set kind=excluded.kind, set_by=excluded.set_by, set_at=now();
  end if;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 보내기. p_items = [{"line_id","kind","vendor","qty","after_plate"}]. after_plate = 도금 다음 도장
create or replace function public.send_mes_finish(p_items jsonb, p_sent_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  o public.orders;
  q numeric;
  away numeric;
  room numeric;
  after_p boolean;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 보낼 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '보낼 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_sent_on is null or p_sent_on > current_date+1 then raise exception '보낸 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update; -- 같은 품목을 동시에 보내지 못하게
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    select * into o from public.orders where id=l.order_id;
    if exists(select from public.mes_order_cancellations c where c.order_id=o.id) then raise exception '% : 취소된 발주서입니다.', o.order_no; end if;
    if o.shipment_status='shipped' then raise exception '% : 이미 출고완료된 발주서입니다.', o.order_no; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '% %번 : 도금인지 도장인지 고르세요.', o.order_no, l.line_no; end if;
    if coalesce(trim(v->>'vendor'),'')='' then raise exception '% %번 : 업체를 고르세요.', o.order_no, l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' then raise exception '% %번 : 수량을 확인하세요.', o.order_no, l.line_no; end if;
    after_p := coalesce((v->>'after_plate')::boolean,false) and v->>'kind'='paint';
    away := coalesce((select sum(public.mes_finish_left(s.id)) from public.mes_finish_shipments s where s.line_id=l.id and s.cancelled_at is null),0);
    if away + q > l.order_qty then
      raise exception '% %번 % : 주문 %개 중 이미 %개가 나가 있어 %개를 더 보낼 수 없습니다.', o.order_no, l.line_no, l.item_name, trim_scale(l.order_qty::numeric), trim_scale(away), trim_scale(q);
    end if;
    room := (case when after_p then least(l.order_qty::numeric, public.mes_finish_good(l.id,'plate')) else l.order_qty::numeric end) - public.mes_finish_settled(l.id, v->>'kind');
    if q > room then
      raise exception '% %번 % : 지금 보낼 수 있는 수량은 %개입니다. 새로고침 후 다시 하세요.', o.order_no, l.line_no, l.item_name, trim_scale(greatest(room,0));
    end if;
    insert into public.mes_finish_shipments(line_id, kind, vendor, qty, sent_on, note, created_by, after_plate)
      values(l.id, v->>'kind', trim(v->>'vendor'), q, p_sent_on, coalesce(trim(p_note),''), actor, after_p);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고. p_items = [{"shipment_id","qty","bad","lost"}]. qty = 정상 수량. bad·lost는 없으면 0
create or replace function public.receive_mes_finish(p_items jsonb, p_received_on date, p_note text default '') returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  s public.mes_finish_shipments;
  q numeric;
  b numeric;
  x numeric;
  rest numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 입고할 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception '입고할 품목을 선택하세요(한 번에 200개까지).'; end if;
  if p_received_on is null or p_received_on > current_date+1 then raise exception '받은 날을 확인하세요.'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'shipment_id' loop
    select * into s from public.mes_finish_shipments where id=(v->>'shipment_id')::uuid for update;
    if not found or s.cancelled_at is not null then raise exception '보낸 기록이 없습니다. 새로고침 후 다시 하세요.'; end if;
    if p_received_on < s.sent_on then raise exception '받은 날이 보낸 날(%)보다 빠릅니다.', s.sent_on; end if;
    q := (v->>'qty')::numeric;
    b := coalesce((v->>'bad')::numeric,0);
    x := coalesce((v->>'lost')::numeric,0);
    rest := public.mes_finish_left(s.id);
    if q is null or 'NaN'::numeric in (q,b,x) or q<0 or b<0 or x<0 or q+b+x<=0 then raise exception '받은 수량을 확인하세요.'; end if;
    if q+b+x > rest then raise exception '남은 수량(%)보다 많이 입고할 수 없습니다.', trim_scale(rest); end if;
    insert into public.mes_finish_receipts(shipment_id, qty, bad, lost, received_on, note, created_by)
      values(s.id, q, b, x, p_received_on, coalesce(trim(p_note),''), actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- 입고 취소(진행중으로 되돌림)
create or replace function public.cancel_mes_finish_receipts(p_receipt_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  x record;
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '입고를 취소할 권한이 없습니다.'; end if;
  if p_receipt_ids is null or cardinality(p_receipt_ids) not between 1 and 200 then raise exception '취소할 입고를 선택하세요.'; end if;
  perform 1 from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) order by l.id for update;
  update public.mes_finish_receipts set cancelled_at=now(), cancelled_by=actor where id = any(p_receipt_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  -- 입고한 뒤 다시 보낸 품목이면, 되돌렸을 때 나가 있는 수량이 주문 수량을 넘을 수 있다
  for x in select l.id, l.item_name, l.order_qty,
      (select coalesce(sum(public.mes_finish_left(s2.id)),0) from public.mes_finish_shipments s2 where s2.line_id=l.id and s2.cancelled_at is null) as away
    from public.order_lines l where l.id in (select s.line_id from public.mes_finish_shipments s join public.mes_finish_receipts r on r.shipment_id=s.id where r.id = any(p_receipt_ids)) loop
    if x.away > x.order_qty then raise exception '% : 다시 보낸 기록이 있어 입고를 취소할 수 없습니다. 다시 보낸 것을 먼저 취소하세요.', x.item_name; end if;
  end loop;
  -- 불량·분실로 되살아난 수량을 이미 다시 보냈거나 "안 보내도 됨"으로 뺐으면 그것부터 되돌려야 한다
  for x in select distinct l.id, l.item_name from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id join public.order_lines l on l.id=s.line_id
    where r.id = any(p_receipt_ids) and r.bad+r.lost > 0 and public.mes_finish_settled(l.id, s.kind) > l.order_qty loop
    raise exception '% : 불량·분실 수량을 이미 다시 보냈거나 뺐습니다. 그것을 먼저 되돌리세요.', x.item_name;
  end loop;
  -- 도금이 끝나 도장까지 보낸 수량의 도금 입고는 취소할 수 없다
  for x in select distinct l.id, l.item_name from public.mes_finish_receipts r join public.mes_finish_shipments s on s.id=r.shipment_id join public.order_lines l on l.id=s.line_id
    where r.id = any(p_receipt_ids) and s.kind='plate'
      and exists(select from public.mes_finish_shipments p where p.line_id=l.id and p.kind='paint' and p.after_plate and p.cancelled_at is null)
      and public.mes_finish_settled(l.id,'paint') > public.mes_finish_good(l.id,'plate') loop
    raise exception '% : 이미 도장을 보내 도금 입고를 취소할 수 없습니다. 도장 보내기를 먼저 취소하세요.', x.item_name;
  end loop;
  return n;
end;
$$;

-- 안 보내도 됨. p_items = [{"line_id","kind","qty"}]
create or replace function public.skip_mes_finish(p_items jsonb) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v jsonb;
  l public.order_lines;
  q numeric;
  n integer := 0;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 바꿀 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 500 then raise exception '품목을 선택하세요(한 번에 500개까지).'; end if;
  for v in select value from jsonb_array_elements(p_items) order by value->>'line_id' loop
    select * into l from public.order_lines where id=(v->>'line_id')::uuid for update;
    if not found then raise exception '품목을 찾을 수 없습니다. 새로고침 후 다시 하세요.'; end if;
    if coalesce(v->>'kind','') not in ('plate','paint') then raise exception '%번 : 도금인지 도장인지 고르세요.', l.line_no; end if;
    q := (v->>'qty')::numeric;
    if q is null or q<=0 or q::text='NaN' or q > l.order_qty - public.mes_finish_settled(l.id, v->>'kind') then
      raise exception '%번 % : 수량이 바뀌었습니다. 새로고침 후 다시 하세요.', l.line_no, l.item_name;
    end if;
    insert into public.mes_finish_skips(line_id, kind, qty, created_by) values(l.id, v->>'kind', q, actor);
    n := n+1;
  end loop;
  return n;
end;
$$;

-- "안 보내도 됨" 되돌리기
create or replace function public.unskip_mes_finish(p_ids uuid[]) returns integer
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  n integer;
begin
  if actor is null or not public.can_manage_finish() then raise exception '후처리를 바꿀 권한이 없습니다(관리자·생산관리·출하 담당자).'; end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 500 then raise exception '되돌릴 품목을 선택하세요.'; end if;
  update public.mes_finish_skips set cancelled_at=now(), cancelled_by=actor where id = any(p_ids) and cancelled_at is null;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 화면용 전체 목록. sent.qty는 해결된 수량(불량·분실은 빼고 안 보내도 됨은 더함), shipments.got은 끝난 수량(정상+불량+분실)
create or replace function public.list_mes_finish(p_days integer default 90) returns jsonb
    language plpgsql stable security definer
    set search_path to ''
    as $$
declare
  since date := current_date - least(greatest(coalesce(p_days,90),1),3650);
  result jsonb;
begin
  if not exists(select from public.profiles where user_id=auth.uid()) then raise exception '후처리 목록을 볼 권한이 없습니다.'; end if;
  with r as (
    select x.shipment_id, sum(x.qty) as good, sum(x.bad) as bad, sum(x.lost) as lost, max(x.received_on) as last_on
    from public.mes_finish_receipts x where x.cancelled_at is null group by x.shipment_id
  ), s as (
    select x.*, coalesce(r.good,0) as good, coalesce(r.bad,0) as bad, coalesce(r.lost,0) as lost,
      coalesce(r.good+r.bad+r.lost,0) as got, r.last_on
    from public.mes_finish_shipments x left join r on r.shipment_id=x.id where x.cancelled_at is null
  ), k as (
    select x.id, x.line_id, x.kind, x.qty, x.created_by, x.created_at from public.mes_finish_skips x where x.cancelled_at is null
  ), t as (
    select u.line_id, u.kind, sum(u.net) as qty, sum(u.gross) as gross, sum(u.good) as good, sum(u.bad) as bad, sum(u.lost) as lost
    from (select s.line_id, s.kind, s.qty-s.bad-s.lost as net, s.qty as gross, s.good, s.bad, s.lost from s
          union all select k.line_id, k.kind, k.qty, 0, 0, 0, 0 from k) u
    group by u.line_id, u.kind
  )
  select jsonb_build_object(
    'can_manage', public.can_manage_finish(),
    'kinds', (select coalesce(jsonb_object_agg(fk.line_id, fk.kind),'{}'::jsonb) from public.mes_finish_kinds fk),
    'sent', (select coalesce(jsonb_agg(jsonb_build_object('line_id',t.line_id,'kind',t.kind,'qty',t.qty,'gross',t.gross,'good',t.good,'bad',t.bad,'lost',t.lost)),'[]'::jsonb) from t),
    'skips', (select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'line_id',k.line_id,'kind',k.kind,'qty',k.qty,'on',(k.created_at at time zone 'Asia/Seoul')::date,'by',coalesce(p.display_name,'')) order by k.created_at desc),'[]'::jsonb)
      from k left join public.profiles p on p.user_id=k.created_by),
    'shipments', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'kind',s.kind,'vendor',s.vendor,'qty',s.qty,'got',s.got,'good',s.good,'bad',s.bad,'lost',s.lost,
        'sent_on',s.sent_on,'last_on',s.last_on,'note',s.note,'by',coalesce(p.display_name,''),
        'receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'qty',x.qty,'bad',x.bad,'lost',x.lost,'received_on',x.received_on,'note',x.note,'by',coalesce(p2.display_name,'')) order by x.received_on, x.created_at),'[]'::jsonb)
          from public.mes_finish_receipts x left join public.profiles p2 on p2.user_id=x.created_by where x.shipment_id=s.id and x.cancelled_at is null)
      ) order by s.sent_on, s.created_at, s.id),'[]'::jsonb)
      from s left join public.profiles p on p.user_id=s.created_by where s.got < s.qty or s.last_on >= since)
  ) into result;
  return result;
end;
$$;

revoke all on function public.mes_finish_left(uuid), public.mes_finish_settled(uuid,text), public.mes_finish_good(uuid,text),
  public.skip_mes_finish(jsonb), public.unskip_mes_finish(uuid[]) from public, anon, authenticated;
grant execute on function public.skip_mes_finish(jsonb), public.unskip_mes_finish(uuid[]) to authenticated;

notify pgrst, 'reload schema';
