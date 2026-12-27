-- 출고관리 "처리" 칸(2026-12-27 사용자 요청: 구매요청과 같은 방식): 출고팀 확인을 잘못 눌렀을 때 되돌리기
-- 진행중(confirmed) → 출고요청(requested). 재고·완료 표시는 출고완료 때만 움직이므로 여기서는 상태와 이력만 바꾼다.
create or replace function public.unconfirm_mes_dispatch(p_id uuid) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  actor uuid := auth.uid();
  v_status text;
begin
  if actor is null or not public.can_handle_dispatch() then raise exception '출하담당자 또는 관리자만 되돌릴 수 있습니다'; end if;
  select status into v_status from public.dispatch_requests where id = p_id for update;
  if not found then raise exception '출고요청을 찾을 수 없습니다'; end if;
  if v_status <> 'confirmed' then raise exception '진행중인 요청만 되돌릴 수 있습니다.'; end if;
  update public.dispatch_requests set status = 'requested', confirmed_at = null, confirmed_by = null, edit_unseen = false where id = p_id;
  insert into public.dispatch_status_history(request_id, old_status, new_status, reason, changed_by) values (p_id, 'confirmed', 'requested', '출고팀 확인 되돌림', actor);
end;
$$;
revoke all on function public.unconfirm_mes_dispatch(uuid) from public, anon;
grant execute on function public.unconfirm_mes_dispatch(uuid) to authenticated;
notify pgrst, 'reload schema';
