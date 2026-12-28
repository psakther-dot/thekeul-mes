-- 출고방식 2개 추가(2026-12-29 사용자 요청): 직납(deliver), 분체사업부 입고(powder). 20261229120000_direct_ship_info 뒤에 적용
-- 배차처럼 주소와 날짜(unload_at)가 있고 차량을 적을 수 있다. 도착 구분(당착/야상)은 배차만. 시간을 안 정하면 00:00으로 둔다.
-- 함수는 지금 DB에 있는 것(권한 묶음 적용본)에서 필요한 줄만 바꾼다. 두 번 실행해도 안전하다. 이카운트로는 보내지 않는다.
alter table public.dispatch_requests drop constraint if exists dispatch_requests_method_check;
alter table public.dispatch_requests add constraint dispatch_requests_method_check check (method in ('vehicle','deliver','powder','parcel'));
alter table public.dispatch_requests drop constraint if exists dispatch_details_valid;
alter table public.dispatch_requests add constraint dispatch_details_valid check (
  (method in ('vehicle','deliver','powder') and unload_at is not null and parcel_type is null)
  or (method = 'parcel' and parcel_type is not null and length(trim(coalesce(sender_info,''))) > 0 and length(trim(coalesce(recipient_info,''))) > 0));

create or replace function public.mes_dispatch_method_name(p_method text, p_parcel_type text) returns text
    language sql immutable set search_path to ''
    as $$ select case p_method when 'vehicle' then '배차출고' when 'deliver' then '직납' when 'powder' then '분체사업부 입고' else p_parcel_type end $$;

do $mig$
declare m record; v_oid oid; v_n integer; v_def text; v_old text; i integer;
  c_utype text := 'v_utype := nullif(p->>''unload_type'','''');';
  c_utype2 text := 'v_utype := case when v_method = ''vehicle'' then nullif(p->>''unload_type'','''') end;';
begin
  for m in select * from (values
    ('create_dispatch_request', array[
      'NOT IN (''vehicle'',''parcel'')', 'NOT IN (''vehicle'',''deliver'',''powder'',''parcel'')',
      '(p_method=''vehicle'' AND p_unload_at IS NULL)', '(p_method<>''parcel'' AND p_unload_at IS NULL)',
      'CASE WHEN p_method=''vehicle'' THEN p_unload_at ELSE', 'CASE WHEN p_method<>''parcel'' THEN p_unload_at ELSE']),
    ('save_mes_dispatch_info', array['case when r.method=''vehicle'' then', 'case when r.method<>''parcel'' then']),
    ('edit_mes_dispatch_request', array[
      'not in (''vehicle'',''parcel'')', 'not in (''vehicle'',''deliver'',''powder'',''parcel'')',
      'if v_method = ''vehicle'' then', 'if v_method <> ''parcel'' then', c_utype, c_utype2,
      'case when r.method=''vehicle'' then ''배차출고'' else r.parcel_type end', 'public.mes_dispatch_method_name(r.method, r.parcel_type)',
      'case when v_method=''vehicle'' then ''배차출고'' else v_ptype end', 'public.mes_dispatch_method_name(v_method, v_ptype)',
      'case when v_method=''vehicle'' then', 'case when v_method<>''parcel'' then']),
    ('fill_mes_direct_dispatch', array[
      'not in (''vehicle'',''parcel'')', 'not in (''vehicle'',''deliver'',''powder'',''parcel'')',
      'if v_method = ''vehicle'' then', 'if v_method <> ''parcel'' then', c_utype, c_utype2,
      'if v_utype is null or v_utype not in (''당착'',''야상'') then', 'if v_method = ''vehicle'' and (v_utype is null or v_utype not in (''당착'',''야상'')) then',
      'case when r.method=''vehicle'' then ''배차출고'' else r.parcel_type end', 'public.mes_dispatch_method_name(r.method, r.parcel_type)',
      'case when v_method=''vehicle'' then ''배차출고'' else v_ptype end', 'public.mes_dispatch_method_name(v_method, v_ptype)'])
  ) t(fn, rep) loop
    select count(*), min(p.oid::bigint)::oid into v_n, v_oid from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = m.fn;
    if v_n <> 1 then raise exception '바꿀 함수가 1개가 아닙니다: % (%개)', m.fn, v_n; end if;
    v_def := pg_catalog.pg_get_functiondef(v_oid); v_old := v_def;
    for i in 1 .. array_length(m.rep, 1) / 2 loop
      if position(m.rep[i*2] in v_def) > 0 then continue; end if; -- 이미 바뀜
      if position(m.rep[i*2-1] in v_def) = 0 then raise exception '%: 바꿀 줄을 찾지 못했습니다: %', m.fn, m.rep[i*2-1]; end if;
      v_def := replace(v_def, m.rep[i*2-1], m.rep[i*2]);
    end loop;
    if v_def <> v_old then execute v_def; end if;
  end loop;
end
$mig$;
notify pgrst, 'reload schema';
