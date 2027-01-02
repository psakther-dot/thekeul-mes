-- 거래명세서 도장 그림(2027-01-02 사용자 요청: 이카운트 거래명세서 양식과 같게). 20261229180000_dispatch_methods 뒤에 적용
-- 도장은 아무나 내려받지 못하게 표를 직접 읽는 길은 막고, 거래명세서 인쇄 권한이 있는 사람만 함수로 읽는다. 이카운트로는 보내지 않는다.
create table if not exists public.mes_company_seal (
  id boolean primary key default true check (id),
  image text not null,
  updated_by uuid,
  updated_at timestamptz not null default now());
alter table public.mes_company_seal enable row level security;
revoke all on public.mes_company_seal from public, anon, authenticated;

create or replace function public.get_mes_company_seal() returns text
    language plpgsql stable security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not (public.has_mes_perm('dispatch.invoice') or public.can_manage_purchase()) then return null; end if;
  return (select image from public.mes_company_seal where id);
end;
$$;

-- p_image: 그림(data:image/png;base64,...), null이면 지움
create or replace function public.save_mes_company_seal(p_image text) returns void
    language plpgsql security definer set search_path to ''
    as $$
begin
  if auth.uid() is null or not public.can_manage_purchase() then raise exception '권한이 없습니다(관리자·생산관리).'; end if;
  if p_image is null then delete from public.mes_company_seal where id; return; end if;
  if p_image !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' then raise exception '도장 그림 형식이 올바르지 않습니다.'; end if;
  if length(p_image) > 400000 then raise exception '도장 그림이 너무 큽니다.'; end if;
  insert into public.mes_company_seal(id, image, updated_by, updated_at) values (true, p_image, auth.uid(), now())
  on conflict (id) do update set image = excluded.image, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.get_mes_company_seal() from public, anon;
revoke all on function public.save_mes_company_seal(text) from public, anon;
grant execute on function public.get_mes_company_seal() to authenticated;
grant execute on function public.save_mes_company_seal(text) to authenticated;
notify pgrst, 'reload schema';
