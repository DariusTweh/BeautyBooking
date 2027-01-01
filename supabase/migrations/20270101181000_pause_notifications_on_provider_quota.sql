-- Pause a channel after the provider signals quota exhaustion. Outbox rows remain
-- durable and retryable; no provider acceptance is inferred from this state.
create table if not exists platform_ops.notification_provider_pauses (
  channel text primary key check(channel in ('email','sms')),
  paused_until timestamptz not null,
  reason text not null check(length(reason)<=160),
  updated_at timestamptz not null default clock_timestamp()
);
alter table platform_ops.notification_provider_pauses enable row level security;
revoke all on platform_ops.notification_provider_pauses from public,anon,authenticated,service_role;
insert into platform_ops.notification_provider_pauses(channel,paused_until,reason)
  values('email',clock_timestamp()+interval '24 hours','Resend daily sending allowance exhausted')
  on conflict(channel) do update set paused_until=greatest(platform_ops.notification_provider_pauses.paused_until,excluded.paused_until),
    reason=excluded.reason,updated_at=clock_timestamp();

create or replace function platform_ops.notification_pause_provider(wanted_channel text, until_at timestamptz, why text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if wanted_channel not in ('email','sms') or until_at<=clock_timestamp() or until_at>clock_timestamp()+interval '2 days' then
    raise exception 'Invalid notification provider pause.' using errcode='22023';
  end if;
  insert into platform_ops.notification_provider_pauses(channel,paused_until,reason)
    values(wanted_channel,until_at,left(coalesce(why,'Provider quota exhausted'),160))
    on conflict(channel) do update set paused_until=greatest(platform_ops.notification_provider_pauses.paused_until,excluded.paused_until),
      reason=excluded.reason,updated_at=clock_timestamp();
end $$;

create or replace function platform_ops.notification_defer_claims(ids uuid[], until_at timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
declare affected integer;
begin
  if ids is null or cardinality(ids)>100 or until_at<=clock_timestamp() then
    raise exception 'Invalid notification deferral.' using errcode='22023';
  end if;
  update platform_ops.notification_outbox set status='queued',attempts=greatest(0,attempts-1),
    next_attempt_at=greatest(next_attempt_at,until_at),updated_at=clock_timestamp(),
    last_error='Deferred while provider quota is paused'
    where id=any(ids) and status='sending';
  get diagnostics affected=row_count;
  return affected;
end $$;

create or replace function platform_ops.notification_provider_resume_at(wanted_channel text) returns timestamptz
language sql stable security definer set search_path='' as $$
  select paused_until from platform_ops.notification_provider_pauses
  where channel=wanted_channel and paused_until>clock_timestamp();
$$;

create or replace function platform_ops.open_group_obligation_reminders()
returns table(event_id uuid,quote_id uuid,phase text,recipient uuid,deadline timestamptz)
language sql stable set search_path='' as $$
  with open_lines as (
    select e.id as event_id,p.quote_id,o.phase,e.organizer_id,p.mode,g.id as guest_id,g.guest_user,
      case when o.phase='deposit' then p.deadline else q.ends_at+interval '7 days' end as deadline,
      greatest(o.cents-group_pay.paid(e.id,g.id,o.phase),0) as principal,
      greatest(o.booking_fee_cents-group_pay.fee_paid(e.id,g.id),0) as fee,
      c.guest_id is not null as sponsored,c.principal_limit,c.includes_fee,c.includes_balance,
      bs.principal_limit as balance_principal_limit,
      case when c.principal_limit is not null then coalesce((
        select sum(a.cents) from group_pay.allocations a join group_pay.charges paid on paid.id=a.charge_id
        where a.event_id=e.id and a.guest_id=g.id and a.phase='deposit' and a.payer_id=e.organizer_id
          and paid.disposition='accepted'
      ),0) end as sponsor_paid,
      coalesce((select sum(a.cents) from group_pay.allocations a join group_pay.charges paid on paid.id=a.charge_id
        where a.event_id=e.id and a.guest_id=g.id and a.phase='balance' and a.payer_id=e.organizer_id
          and paid.disposition='accepted'),0) as balance_sponsor_paid
    from group_ops.events e
    join group_ops.quotes q on q.id=e.accepted_quote and q.merchant_account_id is not null
    join group_pay.plans p on p.quote_id=q.id
    join group_pay.obligations o on o.quote_id=q.id
    join group_ops.guests g on g.id=o.guest_id and g.requested
    join group_pay.quote_consents s on s.quote_id=q.id and s.guest_id=g.id
    left join group_pay.completions complete on complete.event_id=e.id and complete.guest_id=g.id
    left join group_pay.coverage c on c.event_id=e.id and c.guest_id=g.id and c.revoked_at is null and c.authorized_by=e.organizer_id
    left join group_pay.balance_sponsorships bs on bs.event_id=e.id and bs.guest_id=g.id and bs.revoked_at is null and bs.authorized_by=e.organizer_id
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
      case when phase='balance' then case when balance_principal_limit is not null
          then least(principal,greatest(balance_principal_limit-balance_sponsor_paid,0))
          when line.guest_user=line.organizer_id or exists(select from group_pay.representatives r
            where r.event_id=line.event_id and r.guest_id=line.guest_id
              and r.actor_id=line.organizer_id and r.authority='self') then principal
          else 0 end
        when mode='organizer' then principal
        when not sponsored then 0
        when principal_limit is null then principal
        else least(principal,greatest(principal_limit-sponsor_paid,0)) end as organizer_principal,
      case when phase='deposit' and (mode='organizer' or (sponsored and includes_fee)) then fee else 0 end as organizer_fee
    from open_lines line
  ), due as (
    select event_id,quote_id,phase,organizer_id as recipient,deadline,organizer_principal+organizer_fee as cents from portions
    union all
    select event_id,quote_id,phase,guest_user,deadline,principal+fee-organizer_principal-organizer_fee
      from portions where guest_user is distinct from organizer_id
  )
  select due.event_id,due.quote_id,due.phase,due.recipient,due.deadline from due
  where due.recipient is not null and not exists(select from platform_ops.notification_preferences p
    where p.user_id=due.recipient and not p.email_enabled)
  group by due.event_id,due.quote_id,due.phase,due.recipient,due.deadline
  having sum(due.cents)>=50;
$$;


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
        and not exists(select from platform_ops.notification_provider_pauses pause
          where pause.channel=o.channel and pause.paused_until>clock_timestamp())
      order by case
          when o.created_at>=clock_timestamp()-interval '1 day' and o.payload->>'purpose'='slot_recovery' then 0
          when o.created_at>=clock_timestamp()-interval '1 day' and o.purpose in ('reschedule','group_invitation') then 1
          when o.created_at>=clock_timestamp()-interval '1 day' and (
            (o.payload->>'purpose'='individual_refund' and o.payload->>'state'='confirmed')
            or (o.payload->>'kind'='group_refund_status' and o.payload->>'refund_status'='succeeded')
          ) then 1
          else 2 end,
          o.created_at,o.id for update skip locked limit greatest(1,least(coalesce(batch,25),100))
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
    left join lateral platform_ops.current_invitation_destination(c.id) invite on c.purpose='group_invitation'
    order by case
      when c.created_at>=clock_timestamp()-interval '1 day' and c.payload->>'purpose'='slot_recovery' then 0
      when c.created_at>=clock_timestamp()-interval '1 day' and c.purpose in ('reschedule','group_invitation') then 1
          when c.created_at>=clock_timestamp()-interval '1 day' and (
            (c.payload->>'purpose'='individual_refund' and c.payload->>'state'='confirmed')
            or (c.payload->>'kind'='group_refund_status' and c.payload->>'refund_status'='succeeded')
          ) then 1
      else 2 end,
      c.created_at,c.id;
end $$;
revoke all on function platform_ops.notification_pause_provider(text,timestamptz,text),
  platform_ops.notification_defer_claims(uuid[],timestamptz),
  platform_ops.notification_provider_resume_at(text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.notification_pause_provider(text,timestamptz,text),
  platform_ops.notification_defer_claims(uuid[],timestamptz),
  platform_ops.notification_provider_resume_at(text) to beauty_notification_worker;
notify pgrst, 'reload schema';
