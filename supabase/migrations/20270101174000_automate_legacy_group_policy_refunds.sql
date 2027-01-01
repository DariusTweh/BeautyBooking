-- A structured group-wide cutoff predates participant policy snapshots.
-- Use that accepted cutoff when the participant has no newer frozen terms.
-- Historical jobs and approvals retain their original review workflow.
create or replace function group_pay.request_legacy_direct_refunds(wanted uuid, place uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; pol group_pay.policies;
  line record; principal integer:=0; fee integer:=0; timely boolean; job uuid; queued boolean:=false;
  professional_cancel boolean; recipient uuid;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into pol from group_pay.policies where quote_id=e.accepted_quote;
  professional_cancel:=e.status='cancelled' and exists (
    select from public.businesses where id=e.business_id and owner_id=actor
  );
  if place is null then
    if professional_cancel and pol.policy_version='pilot_24h'
      and exists(select from group_ops.quotes where id=e.accepted_quote and merchant_account_id is not null) then
      for recipient in select distinct a.guest_id from group_pay.allocations a
        where a.event_id=wanted and a.guest_id is not null and a.phase='deposit' order by a.guest_id
      loop
        if not group_pay.v1_cancel_place(wanted,recipient,true) then
          perform group_pay.request_legacy_direct_refunds(wanted,recipient);
        end if;
      end loop;
      return;
    end if;
    perform group_pay.request_direct_whole_refund(wanted,null);
    return;
  end if;
  if not exists(select from group_ops.quotes where id=e.accepted_quote and merchant_account_id is not null) then return; end if;
  if exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id=place) then return; end if;
  timely:=coalesce(pol.policy_version='pilot_24h' and
    (professional_cancel or clock_timestamp()<=pol.full_refund_before),false);
  for line in
    select a.*,k.quote_id from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    join group_pay.checkouts k on k.id=c.checkout_id join group_ops.quotes q on q.id=k.quote_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and a.payer_id=k.payer_id
      and c.disposition='accepted' and c.disputed_cents=0 and q.merchant_account_id is not null
      and not exists(select from group_pay.completions where event_id=wanted and guest_id=place)
    order by a.charge_id for update of c
  loop
    principal:=principal+line.cents;
    fee:=fee+line.booking_fee_cents;
    if not timely or line.cents+line.booking_fee_cents=0 or exists(select from group_pay.refund_jobs j where j.charge_id=line.charge_id
      and (j.allocation_fee_cents is null or j.guest_id=place)) then continue; end if;
    job:=gen_random_uuid();
    insert into group_pay.refund_jobs(id,charge_id,cents,reason,source_quote,guest_id,phase,allocation_fee_cents,policy_authorized)
      values(job,line.charge_id,line.cents+line.booking_fee_cents,'approved_adjustment',line.quote_id,place,'deposit',line.booking_fee_cents,true);
    insert into group_pay.v1_place_refund_basis values(job,line.charge_id,place,line.payer_id,line.cents,line.booking_fee_cents);
    queued:=true;
  end loop;
  insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
    values(wanted,place,e.accepted_quote,actor,case when timely then 'guest_timely_refund' else 'guest_late_review' end,
      case when queued then 'refund_queued' else 'pending_human_review' end,principal,fee,clock_timestamp(),pol.full_refund_before);
end $$;

-- Deliver current invitations and refund confirmations ahead of old retry traffic.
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
