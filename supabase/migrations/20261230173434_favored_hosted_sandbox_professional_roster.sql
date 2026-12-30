create table favored_legal.hosted_sandbox_professionals (
  email text primary key check (email = lower(btrim(email)) and email like '%@%'),
  revoked_at timestamptz
);
alter table favored_legal.hosted_sandbox_professionals enable row level security;
revoke all on favored_legal.hosted_sandbox_professionals from public, anon, authenticated, service_role;

create table favored_legal.hosted_sandbox_businesses (
  business_id uuid primary key references public.businesses on delete cascade
);
alter table favored_legal.hosted_sandbox_businesses enable row level security;
revoke all on favored_legal.hosted_sandbox_businesses from public, anon, authenticated, service_role;

create function favored_legal.allow_professional_draft() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.favored_professional_onboarding_open() or exists (
    select from auth.users u
    join favored_legal.hosted_sandbox_professionals p on p.email = lower(u.email)
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
      and not u.is_anonymous and p.revoked_at is null
  );
$$;
revoke all on function favored_legal.allow_professional_draft() from public, anon, authenticated, service_role;
grant execute on function favored_legal.allow_professional_draft() to authenticated;

alter policy favored_controlled_professional_onboarding on public.businesses
  with check (favored_legal.allow_professional_draft());

create function favored_legal.tag_sandbox_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select from auth.users u
    join favored_legal.hosted_sandbox_professionals p on p.email = lower(u.email)
    where u.id = new.owner_id and u.email_confirmed_at is not null and not u.is_anonymous
  ) then
    if new.status <> 'draft' or new.visibility <> 'invite_only' then
      raise exception 'Sandbox workspaces must start as private drafts.' using errcode = '42501';
    end if;
    insert into favored_legal.hosted_sandbox_businesses(business_id) values (new.id);
  end if;
  return new;
end;
$$;
revoke all on function favored_legal.tag_sandbox_business() from public, anon, authenticated, service_role;
create trigger favored_tag_sandbox_business after insert on public.businesses
  for each row execute function favored_legal.tag_sandbox_business();

create function favored_legal.protect_sandbox_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from favored_legal.hosted_sandbox_businesses where business_id = old.id)
      and (new.status = 'published' or new.visibility <> 'invite_only' or new.owner_id <> old.owner_id) then
    raise exception 'Sandbox workspaces cannot be commercially published or reassigned.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function favored_legal.protect_sandbox_business() from public, anon, authenticated, service_role;
create trigger favored_protect_sandbox_business before update of status, visibility, owner_id on public.businesses
  for each row execute function favored_legal.protect_sandbox_business();
