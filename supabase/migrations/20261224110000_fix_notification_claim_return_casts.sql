-- Fix hosted PostgreSQL return-shape compatibility for the restricted worker RPC.
-- auth.users.email is varchar(255) on hosted Supabase; the RPC contract is text.
create or replace function platform_ops.notification_claim(batch integer default 25)
returns table(
  id uuid,
  recipient uuid,
  email text,
  phone text,
  channel text,
  purpose text,
  payload jsonb,
  attempts integer,
  provider_id text
)
language plpgsql security definer set search_path='' as $$
begin
  return query
    with candidates as (
      select o.id
      from platform_ops.notification_outbox o
      where (o.status in ('queued','failed') or
        (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'))
        and o.next_attempt_at<=clock_timestamp() and o.attempts<8
      order by o.created_at
      for update skip locked
      limit greatest(1,least(coalesce(batch,25),100))
    ), claimed as (
      update platform_ops.notification_outbox o
        set status='sending', attempts=o.attempts+1, updated_at=clock_timestamp()
      from candidates c
      where c.id=o.id
      returning o.id,o.recipient,o.channel,o.purpose,o.payload,o.attempts,o.provider_id
    )
    select c.id::uuid,
      c.recipient::uuid,
      u.email::text,
      p.phone_e164::text,
      c.channel::text,
      c.purpose::text,
      c.payload::jsonb,
      c.attempts::integer,
      c.provider_id::text
    from claimed c
    join auth.users u on u.id=c.recipient
    left join platform_ops.notification_preferences p on p.user_id=c.recipient;
end $$;
