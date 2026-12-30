create table favored_legal.professional_onboarding_closure (
  singleton boolean primary key default true check (singleton)
);
alter table favored_legal.professional_onboarding_closure enable row level security;
revoke all on favored_legal.professional_onboarding_closure from public, anon, authenticated, service_role;

create function public.favored_professional_onboarding_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select from favored_legal.professional_onboarding_closure);
$$;
revoke all on function public.favored_professional_onboarding_open() from public, anon, authenticated, service_role;
grant execute on function public.favored_professional_onboarding_open() to authenticated;

create policy favored_controlled_professional_onboarding on public.businesses
  as restrictive for insert to authenticated
  with check ((select public.favored_professional_onboarding_open()));
