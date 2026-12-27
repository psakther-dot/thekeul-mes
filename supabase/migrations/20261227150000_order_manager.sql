-- 담당자별로 보기(2026-12-27, 시안 docs/mockup/my-orders.html B)
-- 작업지시 전·취소 발주서 목록에 당사 담당자(header.ourContact)를 같이 내려준다. 읽기 함수 두 개에 값 하나만 더한다.
-- 권한 줄은 건드리지 않는다. 바꿀 줄을 못 찾으면 전체 취소. 두 번 실행해도 안전하다.
do $do$
declare f text; src text; old_line constant text := '''customer'', coalesce(s.header->>''customer'',''''),';
begin
  foreach f in array array['public.list_mes_unissued_orders()','public.list_mes_work_queue()'] loop
    src := pg_get_functiondef(f::regprocedure);
    if position('''our_contact''' in src) > 0 then continue; end if;
    if (length(src) - length(replace(src, old_line, ''))) / length(old_line) <> 1 then
      raise exception '% 에서 바꿀 줄을 찾지 못했습니다.', f;
    end if;
    execute replace(src, old_line, old_line || ' ''our_contact'', coalesce(s.header->>''ourContact'',''''),');
  end loop;
end $do$;
