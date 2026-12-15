-- 출고완료 → 품목 완료 연동(2026-12-15, 사용자 요청: 작업 완료 전 품목을 출고요청해서 출고완료 처리하면
--   작업지시서·발주서 조회에도 '완료'로 보여야 한다. 지금은 출고완료와 작업지시서 완료 체크가 따로 놀았음)
-- 품목 완료 표시는 mes_line_ready(작업지시서 완료 체크)를 그대로 쓴다.
-- 규칙: 출고요청이 '출고완료(dispatched)'가 되면, 그 요청의 품목 중 출고완료된 수량 합계가 발주수량 이상인 품목을 완료로 표시.
--       (일부만 출고된 품목은 완료로 바꾸지 않음. 이미 완료 체크된 품목은 그대로 둠)
-- 기존 표 구조·함수(process_dispatch_request)는 바꾸지 않고 트리거만 추가. 출고완료 취소 기능은 원래 없음.

create or replace function public.mes_dispatch_marks_lines_done() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.status = 'dispatched' and old.status is distinct from 'dispatched' then
    insert into public.mes_line_ready(line_id, ready_at, ready_by)
    select l.id, now(), coalesce(new.dispatched_by, auth.uid())
      from public.order_lines l
     where l.id in (select i.line_id from public.dispatch_request_items i where i.request_id = new.id)
       and (select coalesce(sum(i2.qty), 0)
              from public.dispatch_request_items i2
              join public.dispatch_requests r2 on r2.id = i2.request_id
             where i2.line_id = l.id and r2.status = 'dispatched') >= l.order_qty
       and coalesce(new.dispatched_by, auth.uid()) is not null
    on conflict (line_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.mes_dispatch_marks_lines_done() from public, anon, authenticated;

drop trigger if exists mes_dispatch_marks_lines_done on public.dispatch_requests;
create trigger mes_dispatch_marks_lines_done
  after update of status on public.dispatch_requests
  for each row execute function public.mes_dispatch_marks_lines_done();

-- 이미 출고완료된 품목도 맞춰 둔다(발주수량 전부 출고완료된 품목만, 이미 완료 체크된 것은 그대로)
insert into public.mes_line_ready(line_id, ready_at, ready_by)
select l.id, max(r.dispatched_at), (array_agg(r.dispatched_by order by r.dispatched_at desc))[1]
  from public.order_lines l
  join public.dispatch_request_items i on i.line_id = l.id
  join public.dispatch_requests r on r.id = i.request_id and r.status = 'dispatched'
 where r.dispatched_by is not null and r.dispatched_at is not null
 group by l.id, l.order_qty
having sum(i.qty) >= l.order_qty
on conflict (line_id) do nothing;
