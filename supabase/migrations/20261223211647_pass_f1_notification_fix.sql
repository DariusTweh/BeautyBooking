-- Qualify preference columns so PL/pgSQL variable names cannot shadow them.
create or replace function platform_ops.enqueue_notification(
  who uuid, channel_name text, notification_purpose text, dedupe text, details jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; sms_enabled_value boolean:=false; sms_opted_out boolean:=false; email_enabled_value boolean:=true;
begin
  if who is null or details is null or jsonb_typeof(details)<>'object' then return null; end if;
  select coalesce(p.email_enabled,true), coalesce(p.sms_enabled,false), coalesce(p.sms_opted_out_at is not null,false)
    into email_enabled_value, sms_enabled_value, sms_opted_out
    from platform_ops.notification_preferences p where p.user_id=who;
  if channel_name='email' and not email_enabled_value then return null; end if;
  if channel_name='sms' and (sms_opted_out or not sms_enabled_value or not exists(
      select from platform_ops.notification_preferences p
      where p.user_id=who and p.sms_enabled and p.sms_consent_at is not null
        and p.sms_opted_out_at is null and p.phone_e164 is not null)) then
    insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload,status,last_error)
      values(who,channel_name,notification_purpose,dedupe,details,'opted_out','SMS consent or phone is missing')
      on conflict (dedupe_key) do nothing returning id into result;
    return result;
  end if;
  insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
    values(who,channel_name,notification_purpose,dedupe,details)
    on conflict (dedupe_key) do nothing returning id into result;
  return result;
end $$;

create or replace function platform_ops.set_notification_preferences(
  email_allowed boolean, sms_allowed boolean, phone text, consent_sms boolean, opt_out_sms boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor();
begin
  if sms_allowed and (not consent_sms or opt_out_sms or phone is null or phone !~ '^\\+[1-9][0-9]{7,14}$') then
    raise exception 'SMS requires an explicit consent, valid phone and no opt-out.' using errcode='22023';
  end if;
  insert into platform_ops.notification_preferences(user_id,email_enabled,sms_enabled,sms_consent_at,sms_opted_out_at,phone_e164,updated_at)
    values(actor,coalesce(email_allowed,true),coalesce(sms_allowed,false),
      case when consent_sms then clock_timestamp() else null end,
      case when opt_out_sms then clock_timestamp() else null end,phone,clock_timestamp())
    on conflict(user_id) do update set email_enabled=excluded.email_enabled,sms_enabled=excluded.sms_enabled,
      sms_consent_at=case when consent_sms then clock_timestamp() else platform_ops.notification_preferences.sms_consent_at end,
      sms_opted_out_at=case when opt_out_sms then clock_timestamp() else null end,
      phone_e164=excluded.phone_e164,updated_at=clock_timestamp();
  return jsonb_build_object('email_enabled',email_allowed,'sms_enabled',sms_allowed,'sms_opted_out',opt_out_sms);
end $$;
revoke all on function platform_ops.set_notification_preferences(boolean,boolean,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function platform_ops.set_notification_preferences(boolean,boolean,text,boolean,boolean) to authenticated;
create or replace function public.set_notification_preferences(
  email_allowed boolean, sms_allowed boolean, phone text, consent_sms boolean, opt_out_sms boolean
) returns jsonb language sql security definer set search_path='' as $$
  select platform_ops.set_notification_preferences(email_allowed,sms_allowed,phone,consent_sms,opt_out_sms)
$$;
revoke all on function public.set_notification_preferences(boolean,boolean,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_notification_preferences(boolean,boolean,text,boolean,boolean) to authenticated;

create or replace function public.finance_review_queue() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor(); result jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(row) order by row.created_at desc),'[]'::jsonb) into result
  from (
    select r.id,r.event_id,r.subject_kind,r.subject_id,r.requested_by,r.requested_cents,r.reason,r.status,r.decision_by,r.decision_at,r.decision_note,r.created_at
    from platform_ops.finance_reviews r join group_ops.events e on e.id=r.event_id join public.businesses b on b.id=e.business_id
    where trust_ops.has_role(actor,'finance') or trust_ops.has_role(actor,'support') or r.requested_by=actor or e.organizer_id=actor or b.owner_id=actor
  ) row;
  return result;
end $$;
revoke all on function public.finance_review_queue() from public,anon,authenticated,service_role;
grant execute on function public.finance_review_queue() to authenticated;
create or replace function public.finance_review_decide(wanted uuid, approve boolean, note text)
returns text language sql security definer set search_path='' as $$
  select platform_ops.decide_finance_review(wanted,approve,note)
$$;
revoke all on function public.finance_review_decide(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.finance_review_decide(uuid,boolean,text) to authenticated;
create or replace function public.attachment_read(wanted uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor(); result jsonb;
begin
  select jsonb_build_object('type',a.content_type,'content',encode(a.content,'base64')) into result
    from trust_ops.attachments a join trust_ops.messages m on m.id=a.id
    where a.id=wanted and a.retention_until>clock_timestamp() and trust_ops.participant(m.booking_id,actor) is not null;
  return result;
end $$;
revoke all on function public.attachment_read(uuid) from public,anon,authenticated,service_role;
grant execute on function public.attachment_read(uuid) to authenticated;
