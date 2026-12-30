alter table trust_ops.v1_dispute_details add column escalated_at timestamptz;
create index favored_v1_dispute_escalation_due on trust_ops.v1_dispute_details(professional_response_by,case_id)
  where escalated_at is null;
create function platform_ops.escalate_v1_disputes(batch_size integer default 25) returns integer
language plpgsql security definer set search_path='' as $$
declare item record; changed integer:=0; actor uuid; notice uuid;
begin
  for item in
    select c.id,c.opened_by,c.booking_id,c.kind,b.owner_id,r.customer_id
    from trust_ops.v1_dispute_details d join trust_ops.cases c on c.id=d.case_id
    join public.businesses b on b.id=c.business_id join public.booking_requests r on r.id=c.booking_id
    where d.escalated_at is null and c.status in ('open','review') and (
      d.topic in ('safety','fraud','unauthorized_charge') or (
        d.professional_response_by<=clock_timestamp() and not exists(
          select from trust_ops.case_events e where e.case_id=c.id and e.actor_id=b.owner_id
            and e.created_at>=d.submitted_at and e.kind='evidence'
        )
      )
    )
    order by case when d.topic in ('safety','fraud','unauthorized_charge') then 0 else 1 end,d.submitted_at,c.id
    limit greatest(1,least(batch_size,100)) for update of c,d skip locked
  loop
    update trust_ops.v1_dispute_details set escalated_at=clock_timestamp() where case_id=item.id;
    update trust_ops.cases set status='review' where id=item.id;
    insert into trust_ops.audit(action,subject,reason)
      values('v1.case.escalated',item.id::text,'Priority intake or professional response deadline');
    notice:=gen_random_uuid();
    for actor in select distinct who from unnest(
      case when trust_ops.case_is_financial(item.kind) then array[item.opened_by,item.owner_id,item.customer_id]
        else array[item.opened_by] end
    ) who loop
      perform trust_ops.notify(actor,notice,'case',item.id);
      perform platform_ops.enqueue_notification(actor,'email','modification','v1:case:escalated:'||item.id||':'||actor,
        jsonb_build_object('purpose','dispute_escalation','case',item.id));
    end loop;
    changed:=changed+1;
  end loop;
  return changed;
end $$;
revoke all on function platform_ops.escalate_v1_disputes(integer) from public,anon,authenticated,service_role;
grant execute on function platform_ops.escalate_v1_disputes(integer) to beauty_notification_worker;

-- Media blobs are removed through the Storage API. The database worker must
-- never delete storage.objects metadata directly or enable automatic purging.
revoke execute on function platform_ops.purge_expired_attachments() from beauty_sandbox_worker;

create function favored_legal.reference_retention_preview(batch_size integer default 25)
returns table(attachment_id uuid, category text)
language sql stable set search_path='' as $$
  select a.id,'reference_photos'::text
  from trust_ops.attachments a
  join trust_ops.messages m on m.attachment=a.id
  join public.booking_requests r on r.id=m.booking_id and r.status='completed'
  join booking_engine.v1_completion c on c.booking_id=r.id and c.finalized_at is not null and c.disputed_at is null
  join favored_legal.retention_categories p on p.category='reference_photos'
  where c.finalized_at+make_interval(days=>p.days)<=statement_timestamp() and a.retention_until<=statement_timestamp() and not favored_legal.reference_protected(a.id)
  order by a.retention_until,a.id limit greatest(1,least(batch_size,100));
$$;
revoke all on function favored_legal.reference_retention_preview(integer) from public,anon,authenticated,service_role;

-- Character class avoids SQL string-escape differences between environments.
alter table platform_ops.notification_preferences drop constraint notification_preferences_phone_e164_check;
alter table platform_ops.notification_preferences add constraint notification_preferences_phone_e164_check
  check (phone_e164 is null or phone_e164 ~ '^[+][1-9][0-9]{7,14}$') not valid;
