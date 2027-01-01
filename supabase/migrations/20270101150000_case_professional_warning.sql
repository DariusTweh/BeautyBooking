create unique index one_professional_warning_per_case
on trust_ops.case_events(case_id) where kind='professional_warning';

create function public.favored_professional_case_warning(wanted uuid, operation uuid default null, reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item trust_ops.cases; professional uuid; warning trust_ops.case_events;
begin
  select * into item from trust_ops.cases where id=wanted for update;
  if item.id is null or not trust_ops.case_operator(actor,item.kind) or trust_ops.can_read_case(item,actor)
    or not exists(select from trust_ops.v1_dispute_details where case_id=wanted
      and topic in ('professional_cancellation','professional_no_show','unauthorized_charge','incorrect_late_fee','service_not_delivered')) then
    if operation is null then return null; end if;
    raise exception 'Independent professional case review required.' using errcode='42501';
  end if;
  select * into warning from trust_ops.case_events where case_id=wanted and kind='professional_warning';
  if operation is null or warning.id is not null then
    return jsonb_build_object('issued_at',warning.created_at);
  end if;
  select owner_id into professional from public.businesses where id=item.business_id;
  if professional is null or professional=actor then
    raise exception 'Independent professional case review required.' using errcode='42501';
  end if;
  reason:=trust_ops.check_text(reason,500);
  insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body)
    values(operation,wanted,actor,case when trust_ops.case_is_financial(item.kind) then 'finance' else 'support' end,
      'professional_warning',reason) returning * into warning;
  insert into trust_ops.audit(actor_id,action,subject,reason)
    values(actor,'case_professional_warning',wanted::text,reason);
  perform platform_ops.enqueue_notification(professional,'email','modification','v1:professional-warning:'||wanted,
    jsonb_build_object('booking_id',item.booking_id,'case',wanted,
      'message','Favored reviewed an appointment and issued a professional warning. Open the case for the decision.'));
  return jsonb_build_object('issued_at',warning.created_at);
end $$;
revoke all on function public.favored_professional_case_warning(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_professional_case_warning(uuid,uuid,text) to authenticated;
