-- 바로 출고한 기록에 출고방식·주소를 나중에 넣기(2026-12-29 사용자 요청): 출고관리에 "확인 필요"로 나오고, 눌러서 채운다.
-- 수량·재고·출고완료 상태는 건드리지 않는다. direct_info_at이 비어 있으면 "확인 필요". 이카운트로는 보내지 않는다.
alter table public.dispatch_requests add column if not exists direct_info_at timestamp with time zone;

create or replace function public.fill_mes_direct_dispatch(p_id uuid, p jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid(); r public.dispatch_requests; ch jsonb := '[]'::jsonb; x record; v_first boolean;
  v_method text := p->>'method'; v_ptype text; v_addr text := btrim(coalesce(p->>'address','')); v_unload timestamptz; v_utype text; v_send text; v_recv text;
begin
  if actor is null or not public.can_note_dispatch() then raise exception '출고 정보를 넣을 권한이 없습니다(관리자·영업·출하 담당).'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '잘못된 요청입니다.'; end if;
  select * into r from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고 기록을 찾을 수 없습니다'; end if;
  if not r.direct or r.status <> 'dispatched' then raise exception '바로 출고완료한 기록에만 넣을 수 있습니다.'; end if;
  if v_method is null or v_method not in ('vehicle','parcel') or v_addr in ('','-') or length(v_addr) > 1000 then raise exception '출고방식과 주소를 확인하세요.'; end if;
  if v_method = 'vehicle' then
    v_unload := nullif(p->>'unload_at','')::timestamptz; v_utype := nullif(p->>'unload_type','');
    if v_unload is null then raise exception '하차 일시를 넣으세요.'; end if;
    if v_utype is null or v_utype not in ('당착','야상') then raise exception '도착 구분은 당착 또는 야상만 고를 수 있습니다'; end if;
  else
    v_ptype := p->>'parcel_type'; v_send := btrim(coalesce(p->>'sender_info','')); v_recv := btrim(coalesce(p->>'recipient_info',''));
    if v_ptype is null or v_ptype not in ('현불택배','착불택배','현불화물','착불화물') or v_send = '' or v_recv = '' then raise exception '택배·화물 정보를 확인하세요.'; end if;
  end if;
  v_first := r.direct_info_at is null;  -- 처음 넣을 때 앞의 값은 임시로 채워 둔 것이라 기록에 안 남김
  for x in select * from (values
      ('출고방식', case when r.method='vehicle' then '배차출고' else r.parcel_type end, case when v_method='vehicle' then '배차출고' else v_ptype end),
      ('도착 구분', r.unload_type, v_utype),
      ('하차일시', to_char(r.unload_at at time zone 'Asia/Seoul','MM-DD HH24:MI'), to_char(v_unload at time zone 'Asia/Seoul','MM-DD HH24:MI')),
      ('주소', r.address, v_addr), ('발화주', r.sender_info, v_send), ('수화주', r.recipient_info, v_recv)) t(label, old, new) loop
    if v_first and coalesce(x.new,'') <> '' then ch := ch || jsonb_build_object('label', x.label, 'before', '', 'after', x.new);
    elsif not v_first and coalesce(x.new,'') <> coalesce(x.old,'') then ch := ch || jsonb_build_object('label', x.label, 'before', coalesce(x.old,''), 'after', coalesce(x.new,'')); end if;
  end loop;
  update public.dispatch_requests set method = v_method, parcel_type = v_ptype, address = v_addr, unload_at = v_unload, unload_type = v_utype,
    sender_info = v_send, recipient_info = v_recv, direct_info_at = now() where id = p_id;
  if jsonb_array_length(ch) > 0 then insert into public.mes_dispatch_changes(request_id, kind, changes, changed_by) values (p_id, 'edit', ch, actor); end if;
  -- 차량·송장·운임도 같이(검사는 원래 함수가 함)
  perform public.save_mes_dispatch_info(p_id, p);
end;
$$;
revoke all on function public.fill_mes_direct_dispatch(uuid, jsonb) from public, anon;
grant execute on function public.fill_mes_direct_dispatch(uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
