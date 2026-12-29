-- The secret only lives in this private delivery envelope while eligible for dispatch.
create table platform_ops.group_invitation_envelopes (
  outbox_id uuid primary key references platform_ops.notification_outbox on delete cascade,
  guest_id uuid not null references group_ops.guests on delete cascade,
  token text not null check(token ~ '^[0-9a-f]{64}$')
);
alter table platform_ops.group_invitation_envelopes enable row level security;
revoke all on platform_ops.group_invitation_envelopes from public,anon,authenticated,service_role,beauty_notification_worker;

create function public.issue_group_email_invite(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; notice uuid; place uuid; secret text;
begin
  result:=public.group_write('invite',payload);
  secret:=result->>'token';
  if secret is null then return result; end if;
  place:=(payload->>'guest')::uuid;
  -- The organizer ID is the actor reference. The actual destination is resolved from the current guest link.
  insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
    values(booking_engine.actor(),'email','group_invitation','group-invitation:'||(payload->>'operation'),'{}')
    on conflict(dedupe_key) do nothing returning id into notice;
  if notice is not null then
    insert into platform_ops.group_invitation_envelopes values(notice,place,secret);
  end if;
  return result;
end $$;

create function platform_ops.current_invitation_destination(wanted uuid)
returns table(email text, secret text)
language sql volatile set search_path='' as $$
  select l.intended_email,x.token
  from platform_ops.group_invitation_envelopes x
  join group_ops.guest_links l on l.guest_id=x.guest_id and l.token_hash=extensions.digest(x.token,'sha256')
  join group_ops.guests g on g.id=l.guest_id
  join group_ops.events e on e.id=g.event_id
  where x.outbox_id=wanted and l.redeemed_at is null and l.revoked_at is null
    and l.expires_at>clock_timestamp() and g.guest_user is null and g.requested
    and e.status not in ('cancelled','declined','completed')
    and not exists(select from auth.users u join platform_ops.notification_preferences p on p.user_id=u.id
      where lower(u.email)=l.intended_email and not p.email_enabled);
$$;

create function platform_ops.purge_group_invitation_envelope() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.purpose='group_invitation' and
    (new.status in ('sent','cancelled','suppressed','opted_out') or (new.status='failed' and new.attempts>=8)) then
    delete from platform_ops.group_invitation_envelopes where outbox_id=new.id;
  end if;
  return new;
end $$;
create trigger group_invitation_envelope_cleanup after update of status on platform_ops.notification_outbox
for each row execute function platform_ops.purge_group_invitation_envelope();

create function platform_ops.group_invitation_send_allowed(wanted uuid, recipient_email text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from platform_ops.current_invitation_destination(wanted) x where x.email=recipient_email) then
    return exists(select from platform_ops.notification_outbox where id=wanted and status='sending' and purpose='group_invitation');
  end if;
  update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp()
    where id=wanted and status='sending' and purpose='group_invitation';
  return false;
end $$;

create function platform_ops.open_group_obligation_reminders()
returns table(event_id uuid,quote_id uuid,phase text,recipient uuid,deadline timestamptz)
language sql stable set search_path='' as $$
  with open_lines as (
    select e.id as event_id,p.quote_id,o.phase,e.organizer_id,p.mode,g.id as guest_id,g.guest_user,
      case when o.phase='deposit' then p.deadline else q.ends_at+interval '7 days' end as deadline,
      greatest(o.cents-group_pay.paid(e.id,g.id,o.phase),0) as principal,
      greatest(o.booking_fee_cents-group_pay.fee_paid(e.id,g.id),0) as fee,
      c.guest_id is not null as sponsored,c.principal_limit,c.includes_fee,c.includes_balance,
      case when c.principal_limit is not null then coalesce((
        select sum(a.cents) from group_pay.allocations a join group_pay.charges paid on paid.id=a.charge_id
        where a.event_id=e.id and a.guest_id=g.id and a.phase='deposit' and a.payer_id=e.organizer_id
          and paid.disposition='accepted'
      ),0) end as sponsor_paid
    from group_ops.events e
    join group_ops.quotes q on q.id=e.accepted_quote and q.merchant_account_id is not null
    join group_pay.plans p on p.quote_id=q.id
    join group_pay.obligations o on o.quote_id=q.id
    join group_ops.guests g on g.id=o.guest_id and g.requested
    join group_pay.quote_consents s on s.quote_id=q.id and s.guest_id=g.id
    left join group_pay.completions complete on complete.event_id=e.id and complete.guest_id=g.id
    left join group_pay.coverage c on c.event_id=e.id and c.guest_id=g.id and c.revoked_at is null and c.authorized_by=e.organizer_id
    where e.status in ('confirmed','completed')
      and ((o.phase='deposit' and p.state='provisional' and p.deadline>statement_timestamp() and p.deadline<=statement_timestamp()+interval '1 hour')
        or (o.phase='balance' and p.state='confirmed' and q.ends_at+interval '7 days'>statement_timestamp()
          and complete.completed_at<=statement_timestamp()-interval '1 day'
          and not exists(select from group_pay.external_balances x where x.event_id=e.id and x.guest_id=g.id
            and x.quote_id=q.id and x.status in ('reported','contested'))))
      and not exists(select from group_pay.checkout_lines l join group_pay.checkouts k on k.id=l.checkout_id
        where k.event_id=e.id and l.guest_id=g.id and l.phase=o.phase
          and (k.state in ('review','refund_due') or (k.state in ('creating','open') and k.expires_at>statement_timestamp())))
  ), portions as (
    select line.*,
      case when mode='organizer' then principal
        when not sponsored then 0
        when phase='balance' then case when includes_balance then principal else 0 end
        when principal_limit is null then principal
        else least(principal,greatest(principal_limit-sponsor_paid,0)) end as organizer_principal,
      case when mode='organizer' or (sponsored and phase='deposit' and includes_fee) then fee else 0 end as organizer_fee
    from open_lines line
  ), due as (
    select event_id,quote_id,phase,organizer_id as recipient,deadline,organizer_principal+organizer_fee as cents from portions
    union all
    select event_id,quote_id,phase,guest_user,deadline,principal+fee-organizer_principal-organizer_fee
      from portions where mode='guests' and guest_user is distinct from organizer_id
  )
  select due.event_id,due.quote_id,due.phase,due.recipient,due.deadline from due
  where due.recipient is not null and not exists(select from platform_ops.notification_preferences p
    where p.user_id=due.recipient and not p.email_enabled)
  group by due.event_id,due.quote_id,due.phase,due.recipient,due.deadline
  having sum(due.cents)>=50;
$$;

alter table platform_ops.notification_outbox drop constraint notification_outbox_purpose_check,
  add constraint notification_outbox_purpose_check check (purpose in
    ('confirmation','cancellation','reschedule','modification','payment_status','finance_review',
     'appointment_reminder','group_invitation','group_payment_obligation'));

create function platform_ops.schedule_group_obligation_reminders() returns void
language sql security definer set search_path='' as $$
  insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
  select r.recipient,'email','group_payment_obligation',
    concat_ws(':','group-obligation',r.quote_id,r.phase,r.recipient,extract(epoch from r.deadline)),
    jsonb_build_object('group_event_id',r.event_id,'quote_id',r.quote_id,'phase',r.phase,'deadline',r.deadline)
  from platform_ops.open_group_obligation_reminders() r
  on conflict(dedupe_key) do update set status='queued',next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    where platform_ops.notification_outbox.status='cancelled'
      and platform_ops.notification_outbox.provider_id is null and platform_ops.notification_outbox.attempts<8;
$$;

create function platform_ops.group_obligation_send_allowed(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'group_payment_obligation' then return false; end if;
  if exists(select from platform_ops.open_group_obligation_reminders() r
    where r.recipient=item.recipient and r.event_id::text=item.payload->>'group_event_id'
      and r.quote_id::text=item.payload->>'quote_id' and r.phase=item.payload->>'phase'
      and r.deadline=(item.payload->>'deadline')::timestamptz) then return true; end if;
  update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp() where id=wanted;
  return false;
end $$;

create or replace function platform_ops.notification_claim(batch integer default 25)
returns table(id uuid,recipient uuid,email text,phone text,channel text,purpose text,payload jsonb,attempts integer,provider_id text)
language plpgsql security definer set search_path='' as $$
begin
  perform platform_ops.schedule_group_obligation_reminders();
  update platform_ops.notification_outbox o set status='cancelled',updated_at=clock_timestamp()
    where o.id in (select x.outbox_id from platform_ops.group_invitation_envelopes x
      where not exists(select from platform_ops.current_invitation_destination(x.outbox_id)))
      and (o.status in ('queued','failed') or (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'));
  return query
    with candidates as (
      select o.id from platform_ops.notification_outbox o
      where (o.status in ('queued','failed') or (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'))
        and o.provider_id is null and o.next_attempt_at<=clock_timestamp() and o.attempts<8
      order by o.created_at for update skip locked limit greatest(1,least(coalesce(batch,25),100))
    ), claimed as (
      update platform_ops.notification_outbox o set status='sending',attempts=o.attempts+1,updated_at=clock_timestamp()
      from candidates c where c.id=o.id returning o.*
    )
    select c.id,c.recipient,case when c.purpose='group_invitation' then invite.email else u.email::text end,
      p.phone_e164::text,c.channel,c.purpose,
      case when invite.secret is not null then c.payload||jsonb_build_object('invite_token',invite.secret) else c.payload end,
      c.attempts,c.provider_id
    from claimed c join auth.users u on u.id=c.recipient
    left join platform_ops.notification_preferences p on p.user_id=c.recipient
    left join lateral platform_ops.current_invitation_destination(c.id) invite on c.purpose='group_invitation';
end $$;

revoke execute on function public.issue_group_email_invite(jsonb),
  platform_ops.current_invitation_destination(uuid),platform_ops.purge_group_invitation_envelope(),
  platform_ops.group_invitation_send_allowed(uuid,text),platform_ops.open_group_obligation_reminders(),
  platform_ops.schedule_group_obligation_reminders(),platform_ops.group_obligation_send_allowed(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.issue_group_email_invite(jsonb) to authenticated;
grant execute on function platform_ops.group_invitation_send_allowed(uuid,text),
  platform_ops.group_obligation_send_allowed(uuid) to beauty_notification_worker;
