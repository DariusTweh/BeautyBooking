-- Retain all payment-linked and finance-reviewed evidence. This worker command
-- only covers expired photos from closed group records with no Checkout.
create index group_reference_expiry_idx on group_ops.reference_images(expires_at);

create function platform_ops.purge_expired_group_references(batch_size integer default 100, dry_run boolean default true)
returns integer
language plpgsql security definer set search_path='' as $$
declare found_count integer;
begin
  if batch_size is null or batch_size not between 1 and 100 or dry_run is null then
    raise exception 'Use a batch of 1 to 100 reference images.' using errcode='22023';
  end if;
  with candidates as (
    select image.id
    from group_ops.reference_images image join group_ops.events e on e.id=image.event_id
    where image.expires_at<=clock_timestamp() and e.status in ('cancelled','completed')
      and not exists(select from group_pay.checkouts k where k.event_id=e.id)
      and not exists(select from platform_ops.finance_reviews review where review.event_id=e.id)
    order by image.expires_at,image.id
    limit batch_size
    for update of e,image skip locked
  ), removed as (
    delete from group_ops.reference_images image using candidates c where image.id=c.id and not dry_run returning image.id
  )
  select case when dry_run then (select count(*) from candidates) else (select count(*) from removed) end into found_count;
  return found_count;
end $$;
revoke execute on function platform_ops.purge_expired_group_references(integer,boolean)
  from public,anon,authenticated,service_role,beauty_notification_worker;
grant execute on function platform_ops.purge_expired_group_references(integer,boolean) to beauty_sandbox_worker;
