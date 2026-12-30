create or replace function favored_legal.protect_sandbox_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from favored_legal.hosted_sandbox_businesses where business_id = old.id)
      and (new.visibility <> 'invite_only' or new.owner_id <> old.owner_id
        or (new.status = 'published' and not exists (
          select from stripe_sandbox.merchant_enrollments e
          join stripe_sandbox.merchant_accounts m on m.business_id=e.business_id and m.account_id=e.account_id
          join auth.users u on u.id=new.owner_id and u.email_confirmed_at is not null
          join favored_legal.hosted_sandbox_professionals p on p.email=lower(u.email) and p.revoked_at is null
          where e.business_id=new.id
        ))) then
    raise exception 'Sandbox workspaces require an enrolled merchant for private booking and cannot be publicly listed or reassigned.' using errcode = '42501';
  end if;
  return new;
end;
$$;
