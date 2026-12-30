-- Run in a transaction with a temporary catalog_source(document jsonb) populated from
-- FAVORED_SANDBOX_CATALOG_INVENTORY.json.
do $$
<<catalog_import>>
declare
  studio uuid := '70a941d1-d0ed-4975-9ada-1c7b7e642a66';
  owner uuid;
  source jsonb := (select document from catalog_source);
  item jsonb;
  service_id uuid;
  addon_id uuid;
  service_name text;
  existing_name text;
  category_name text;
  details jsonb;
  preparation text;
  requirements text;
  linked jsonb;
  groups jsonb;
  mapped_addons jsonb := '{}';
  terms jsonb;
begin
  select b.owner_id into strict owner
  from public.businesses b
  join auth.users u on u.id=b.owner_id
  join stripe_sandbox.merchant_accounts m on m.business_id=b.id
  join favored_legal.hosted_sandbox_businesses demo on demo.business_id=b.id
  where b.id=studio and b.visibility='invite_only' and lower(u.email)='tktestingapp@gmail.com'
    and m.account_id='acct_1UsRAIPVE00Wpbwl'
  for update of b;

  for item in select value from jsonb_array_elements(source->'addons') loop
    service_name := case item->>'source_id'
      when '2820602' then 'Blow-dry'
      when '3808263' then 'Human hair boho curls'
      when '2820609' then 'Synthetic boho curls'
      when '3461759' then 'Hair jewelry'
      else item->>'name' end;
    select a.id into addon_id from public.service_add_ons a
    where a.business_id=studio and lower(a.name)=lower(service_name)
    order by a.id limit 1;
    if addon_id is null then
      insert into public.service_add_ons(business_id,name,price_cents,duration_minutes)
      values(studio,service_name,(item->>'price_cents')::integer,(item->>'duration_minutes')::integer)
      returning id into addon_id;
    else
      update public.service_add_ons set price_cents=(item->>'price_cents')::integer,
        duration_minutes=(item->>'duration_minutes')::integer where id=addon_id;
    end if;
    mapped_addons := mapped_addons || jsonb_build_object(item->>'source_id',addon_id);
  end loop;

  for item in select value from jsonb_array_elements(source->'services') loop
    category_name := item->>'source_category';
    existing_name := case item->>'source_id'
      when '33451980' then 'Medium knotless braids'
      when '33451831' then 'Small knotless braids'
      when '33451758' then 'Extra-small knotless braids'
      when '33500686' then 'Loc retwist'
      when '33500913' then 'Children''s natural hairstyle'
      when '33500945' then 'Children''s braiding hairstyle'
      when '45991384' then 'Frontal wig installation'
      else null end;
    service_name := coalesce(existing_name,item->>'source_name');
    select s.id into service_id from public.services s where s.business_id=studio
      and (s.menu_details->>'sourceServiceId'=item->>'source_id'
        or (existing_name is not null and lower(s.name)=lower(existing_name)))
      order by (s.menu_details->>'sourceServiceId'=item->>'source_id') desc nulls last, s.id limit 1;

    select coalesce(jsonb_agg(mapped_addons->id),'[]') into linked
    from jsonb_array_elements_text(item->'eligible_addon_ids') id where mapped_addons ? id;
    select coalesce(jsonb_agg(jsonb_build_object('name',name,'min',0,'max',1,'ids',ids)),'[]') into groups
    from (
      select g.name,jsonb_agg(mapped_addons->a.id) as ids
      from (values
        ('Hair length',array['2820475','2820481','2820486','2820507','2820517','2820523']),
        ('Boho curl material',array['3808263','2820609']),
        ('Braid size',array['6659035','6659031','6659025','2820720']),
        ('Part',array['3777524','3777529']),
        ('Baby hairs',array['2820612','2820610','2820611']),
        ('Finish',array['3777539','3777543','3777541']),
        ('Twist style',array['3777441','3777438'])
      ) g(name,options) cross join lateral unnest(g.options) a(id)
      where (item->'eligible_addon_ids') ? a.id and mapped_addons ? a.id
      group by g.name
    ) grouped;

    preparation := 'Arrive with clean, fully detangled hair.';
    requirements := case category_name when 'KIDS STYLES' then 'Ages five and older. Guardian attendance for children under ten.'
      when 'WIG INSTALLS' then 'Drop off the wig 72 hours before the appointment.' else '' end;
    details := jsonb_build_object('sourceServiceId',item->>'source_id','sourceCategory',category_name,
      'category',case when category_name in ('LOCS','NATURAL HAIR STYLES','WIG INSTALLS') then 'hair_styling' else 'braiding' end,
      'addonIds',linked,'optionGroups',groups,'notes','Synthetic demonstration · '||initcap(lower(category_name)),
      'preparation',preparation,'bookingRestrictions',requirements,'addOn','','addOnMode','quote');
    if service_id is null then
      insert into public.services(business_id,name,description,duration_minutes,labor_cents,materials_cents,menu_details)
      values(studio,service_name,concat_ws(' · ',details->>'notes',preparation,nullif(requirements,'')),
        (item->>'duration_minutes')::integer,(item->>'price_cents')::integer,0,details)
      returning id into service_id;
    else
      update public.services set name=service_name,
        description=concat_ws(' · ',details->>'notes',preparation,nullif(requirements,'')),
        duration_minutes=(item->>'duration_minutes')::integer,labor_cents=(item->>'price_cents')::integer,
        materials_cents=0,menu_details=details where id=service_id;
    end if;

    terms := jsonb_build_object('late_fee_cents',least(1500,(item->>'price_cents')::integer/10),'late_minutes',15);
    if category_name='WIG INSTALLS' then
      terms := terms || '{"dropoff_hours":72,"dropoff_instructions":"Drop off the wig 72 hours before the appointment."}'::jsonb;
    end if;
    if terms is distinct from (
      select p.terms from booking_engine.stylist_policy_versions p where p.business_id=studio and p.service_id=catalog_import.service_id
      order by p.published_at desc,p.id desc limit 1
    ) then
      perform booking_engine.validate_stylist_policy(terms);
      insert into booking_engine.stylist_policy_versions(business_id,service_id,terms,published_by)
      values(studio,service_id,terms,owner);
    end if;
  end loop;
end $$;
