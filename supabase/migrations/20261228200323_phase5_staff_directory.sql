create function public.favored_hq_lookup(scope text, lookup text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); customer uuid; outcome jsonb; term text:=btrim(lookup);
  support boolean:=trust_ops.has_role(uid,'support'); finance boolean:=trust_ops.has_role(uid,'finance');
begin
  if scope not in ('stylist','customer') or term is null or char_length(term) not between 2 and 254 then
    raise exception 'Enter a valid directory search.' using errcode='22023';
  end if;
  if not (support or (scope='stylist' and trust_ops.has_role(uid,'verification'))) then
    raise exception 'Directory access is unavailable.' using errcode='42501';
  end if;

  if scope='stylist' then
    insert into trust_ops.audit(actor_id,action,subject) values(uid,'directory_search','stylist');
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'name',b.name,'professionalName',b.professional_name,'location',concat_ws(', ',b.city,b.region),
      'status',b.status,'setupStep',b.setup_step,'visibility',b.visibility,
      'activeServices',(select count(*) from public.services s where s.business_id=b.id and s.active),
      'hasPolicy',exists(select from booking_engine.stylist_policy_versions v where v.business_id=b.id and v.service_id is null),
      'weeklyAvailability',exists(select from public.availability_rules a where a.business_id=b.id),
      'sandboxMerchantLinked',exists(select from stripe_sandbox.merchant_accounts m where m.business_id=b.id),
      'identityVerified',exists(select from trust_ops.verifications v where v.business_id=b.id and v.kind='identity' and v.status='verified'
        and (v.expires_at is null or v.expires_at>=current_date)),
      'appointments',case when support then coalesce((select jsonb_agg(to_jsonb(x)) from (
        select r.id,r.service_name as service,r.status,r.requested_start as requested
        from public.booking_requests r where r.business_id=b.id order by r.created_at desc limit 8
      ) x),'[]'::jsonb) end,
      'cases',case when support then coalesce((select jsonb_agg(to_jsonb(x)) from (
        select c.id,c.kind,trust_ops.case_state(c) as status from trust_ops.cases c
        where c.business_id=b.id order by c.created_at desc limit 8
      ) x),'[]'::jsonb) end
    ) order by b.name,b.id) from (
      select * from public.businesses locate
      where strpos(lower(locate.name),lower(term))>0 or strpos(lower(locate.professional_name),lower(term))>0
      order by locate.name,locate.id limit 20
    ) b),'[]'::jsonb);
  end if;

  select u.id into customer from auth.users u
    where lower(u.email)=lower(term) and u.email_confirmed_at is not null and not u.is_anonymous;
  insert into trust_ops.audit(actor_id,action,subject) values(uid,'directory_search',coalesce(customer::text,'customer'));
  if customer is null then return null; end if;
  select jsonb_build_object(
    'appointments',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select r.id,r.service_name as service,r.business_name as stylist,r.status,
        coalesce(b.starts_at,r.requested_start) as starts,
        exists(select from public.booking_quotes q join booking_engine.policy_acceptances a on a.quote_id=q.id
          where q.request_id=r.id and a.customer_id=customer) as accepted_policy
      from public.booking_requests r left join public.bookings b on b.id=r.id
      where r.customer_id=customer order by r.created_at desc limit 20
    ) x),'[]'::jsonb),
    'cases',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select c.id,c.kind,trust_ops.case_state(c) as status from trust_ops.cases c
      where c.opened_by=customer or exists(select from public.booking_requests r where r.id=c.booking_id and r.customer_id=customer)
      order by c.created_at desc limit 20
    ) x),'[]'::jsonb),
    'qualifyingVisits',(select least(count(*),5) from platform_ops.welcome_reward_progress p where p.customer_id=customer and p.qualifies),
    'rewardState',coalesce((select r.state from platform_ops.welcome_rewards r where r.customer_id=customer),'pending'),
    'sandboxPayments',case when finance then coalesce((select jsonb_agg(to_jsonb(x)) from (
      select c.id,c.phase,c.disposition,c.gross,c.external_refunded as refunded
      from stripe_sandbox.charges c join public.booking_requests r on r.id=c.booking_id where r.customer_id=customer
      order by c.recorded_at desc limit 20
    ) x),'[]'::jsonb) end
  ) into outcome;
  return outcome;
end $$;
revoke execute on function public.favored_hq_lookup(text,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_hq_lookup(text,text) to authenticated;
