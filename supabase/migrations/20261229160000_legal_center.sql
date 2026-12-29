-- Legal versions are separately accepted from immutable appointment quotes.
create schema favored_legal;
revoke all on schema favored_legal from public, anon, authenticated, service_role;

alter table trust_ops.staff drop constraint staff_role_check;
alter table trust_ops.staff add constraint staff_role_check
  check (role in ('support','verification','finance','analyst','legal_owner'));

create table favored_legal.documents (
  id uuid primary key default gen_random_uuid(),
  slug text not null check (slug in ('customer-terms','independent-stylist-agreement','privacy-cookies',
    'payment-cancellation-refunds','customer-protection','stylist-protection','group-guardian-terms',
    'loyalty-rewards','community-standards','electronic-communications-content')),
  version text not null check (version ~ '^[a-zA-Z0-9][a-zA-Z0-9.-]{0,31}$'),
  title text not null check (length(btrim(title)) between 1 and 120),
  summary text not null check (length(btrim(summary)) between 1 and 500),
  body text not null check (length(btrim(body)) between 1 and 40000),
  created_at timestamptz not null default clock_timestamp(),
  approved_at timestamptz,
  approved_by uuid,
  effective_at timestamptz,
  material boolean not null default false,
  unique (slug,version),
  unique (slug,effective_at),
  check (effective_at is null or approved_at is not null and effective_at >= approved_at)
);
alter table favored_legal.documents enable row level security;

create table favored_legal.acceptances (
  document_id uuid not null references favored_legal.documents,
  account_id uuid not null,
  context text not null,
  subject_id uuid not null,
  place_id uuid not null default '00000000-0000-0000-0000-000000000000',
  authority text not null default 'none' check (authority in ('none','self','organizer_managed','guardian')),
  accepted_at timestamptz not null default clock_timestamp(),
  primary key (account_id,context,subject_id,place_id,authority,document_id)
);
alter table favored_legal.acceptances enable row level security;

create table favored_legal.cases (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null,
  kind text not null check (kind in ('privacy','enforcement','appeal')),
  reason text not null check (length(btrim(reason)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  resolved_at timestamptz,
  outcome text check (length(btrim(outcome)) between 1 and 2000)
);
alter table favored_legal.cases enable row level security;

create function favored_legal.current_documents() returns setof favored_legal.documents
language sql stable set search_path='' as $$
  select distinct on (slug) * from favored_legal.documents
  where effective_at <= statement_timestamp()
  order by slug,effective_at desc;
$$;

create function favored_legal.requirements(scope text) returns setof favored_legal.documents
language sql stable set search_path='' as $$
  -- Material account-wide changes also apply at future booking and stylist activity.
  select d.* from favored_legal.current_documents() d
  where d.slug = any(case scope
    when 'registration' then array['customer-terms','privacy-cookies','community-standards','electronic-communications-content']
    when 'stylist' then array['independent-stylist-agreement','stylist-protection','privacy-cookies','community-standards','electronic-communications-content']
    when 'individual' then array['customer-terms','payment-cancellation-refunds','customer-protection']
    when 'instant' then array['customer-terms','payment-cancellation-refunds','customer-protection','electronic-communications-content']
    when 'group' then array['customer-terms','group-guardian-terms','customer-protection']
    when 'guardian' then array['group-guardian-terms','privacy-cookies']
    when 'individual-payment' then array['payment-cancellation-refunds','electronic-communications-content']
    when 'group-payment' then array['payment-cancellation-refunds','group-guardian-terms','electronic-communications-content']
    when 'reward' then array['loyalty-rewards']
    else array[]::text[] end)
  union
  select d.* from favored_legal.current_documents() d
  where scope in ('stylist','individual','instant','group')
    and d.slug in ('privacy-cookies','community-standards','electronic-communications-content')
    and exists (select from favored_legal.documents v where v.slug=d.slug and v.material and v.effective_at<=statement_timestamp());
$$;

create function public.favored_legal_public(scope text default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id',d.id,'slug',d.slug,'version',d.version,'title',d.title,'summary',d.summary,
      'effective_at',d.effective_at,'current',c.id is not null)
      || case when scope is null then jsonb_build_object('body',d.body) else '{}'::jsonb end
    order by d.slug,d.effective_at desc),'[]'::jsonb)
  from favored_legal.documents d
  left join favored_legal.current_documents() c on c.id=d.id
  where d.effective_at <= statement_timestamp()
    and (scope is null or d.id in (select id from favored_legal.requirements(scope)));
$$;
revoke execute on function public.favored_legal_public(text) from public;
grant execute on function public.favored_legal_public(text) to anon,authenticated;

create function favored_legal.record_acceptance(uid uuid, scope text, subject uuid, versions uuid[], place uuid default null, authority text default null)
returns void language plpgsql set search_path='' as $$
declare applicable uuid[];
begin
  select coalesce(array_agg(id order by id),'{}') into applicable from favored_legal.requirements(scope);
  if applicable is distinct from array(select distinct v from unnest(coalesce(versions,'{}')) v order by v) then
    raise exception 'Review the current legal agreements.' using errcode='22023';
  end if;
  insert into favored_legal.acceptances(document_id,account_id,context,subject_id,place_id,authority)
    select id,uid,scope,subject,coalesce(place,'00000000-0000-0000-0000-000000000000'),coalesce(authority,'none') from unnest(applicable) id
    on conflict do nothing;
end $$;

create function favored_legal.registration_evidence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.is_anonymous then return new; end if;
  perform favored_legal.record_acceptance(new.id,'registration',new.id,
    array(select v::uuid from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'legal_versions','[]')) v));
  -- Keep the evidence in the protected ledger, independent of editable user metadata.
  new.raw_user_meta_data := new.raw_user_meta_data - 'legal_versions';
  return new;
end $$;
create trigger favored_legal_registration before insert on auth.users
for each row execute function favored_legal.registration_evidence();

create function public.favored_legal_accept(scope text, subject uuid, versions uuid[], place uuid default null, authority text default null)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid := trust_ops.actor();
begin
  if subject is null or scope is null or scope not in ('stylist','individual','instant','group','guardian','individual-payment','group-payment')
    or (scope='stylist' and subject<>uid)
    or (scope in ('individual','individual-payment') and trust_ops.participant(subject,uid) is distinct from 'customer')
    or (scope in ('group','guardian','group-payment') and not exists(
      select from group_ops.events e where e.id=subject and (e.organizer_id=uid or exists(
        select from group_ops.guests g where g.event_id=e.id and g.guest_user=uid and (place is null or g.id=place)))))
    or (place is not null and not exists(select from group_ops.guests g where g.id=place and g.event_id=subject))
    or (scope='guardian' and (place is null or authority is null or authority not in ('self','organizer_managed','guardian')))
    or (scope<>'guardian' and authority is not null) then
    raise exception 'Acceptance context is unavailable.' using errcode='42501';
  end if;
  perform favored_legal.record_acceptance(uid,scope,subject,versions,place,authority);
end $$;
revoke execute on function public.favored_legal_accept(text,uuid,uuid[],uuid,text) from public,anon;
grant execute on function public.favored_legal_accept(text,uuid,uuid[],uuid,text) to authenticated;

create function public.favored_legal_staff(command text, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); owner_role boolean; support_role boolean; target uuid; previous favored_legal.documents;
  result jsonb; effective timestamptz; audited_reason text default '';
begin
  owner_role:=trust_ops.has_role(uid,'legal_owner');
  support_role:=trust_ops.has_role(uid,'support');
  if not owner_role and not support_role then raise exception 'Legal access required.' using errcode='42501'; end if;
  if command='overview' then
    return jsonb_build_object('owner',owner_role,
      'documents',case when owner_role then (select coalesce(jsonb_agg(to_jsonb(d)-'body'),'[]') from
        (select * from favored_legal.documents order by created_at desc limit 100) d) else '[]'::jsonb end,
      'cases',(select coalesce(jsonb_agg(c),'[]') from
        (select * from favored_legal.cases where owner_role or kind='privacy' order by resolved_at is not null,created_at desc limit 100) c),
      'audit',(select coalesce(jsonb_agg(a),'[]') from
        (select * from trust_ops.audit where action like 'legal.%' and (owner_role or action like 'legal.privacy.%')
          order by id desc limit 100) a));
  end if;

  if command in ('case-open','case-resolve') then
    if command='case-open' then
      if not owner_role and payload->>'kind' is distinct from 'privacy' then raise exception 'Legal owner required.' using errcode='42501'; end if;
      insert into favored_legal.cases(subject_id,kind,reason,created_by)
        values ((payload->>'subject')::uuid,payload->>'kind',payload->>'reason',uid) returning id,kind into target,audited_reason;
      command:=audited_reason||'.opened';
    else
      update favored_legal.cases set resolved_at=clock_timestamp(),outcome=payload->>'outcome'
        where id=(payload->>'id')::uuid and resolved_at is null and (owner_role or kind='privacy')
          and nullif(btrim(payload->>'outcome'),'') is not null returning id,kind into target,audited_reason;
      if target is null then raise exception 'Case unavailable.' using errcode='42501'; end if;
      command:=audited_reason||'.resolved';
    end if;
    audited_reason:='';
  else
    if not owner_role then raise exception 'Legal owner required.' using errcode='42501'; end if;
    if command='draft' then
      insert into favored_legal.documents(slug,version,title,summary,body)
        values (payload->>'slug',payload->>'version',payload->>'title',payload->>'summary',payload->>'body') returning id into target;
    elsif command in ('review','approve','schedule','unschedule') then
      select * into previous from favored_legal.documents where id=(payload->>'id')::uuid for update;
      if not found then raise exception 'Version unavailable.' using errcode='22023'; end if;
      target:=previous.id;
      if command='review' then return to_jsonb(previous); end if;
      if command='approve' then
        if previous.approved_at is not null or payload->>'confirm' is distinct from 'yes'
          or (previous.body||previous.summary||previous.title) ~* '(pending owner approval|effective date unset|\[[A-Z][^]]*\]|\mTODO\M)'
          or length(previous.body)<500 then
          raise exception 'Resolve draft markers and explicitly confirm approval.' using errcode='22023';
        end if;
        update favored_legal.documents set approved_at=clock_timestamp(),approved_by=uid where id=target;
      elsif command='schedule' then
        effective:=(payload->>'effective')::timestamptz;
        if previous.approved_at is null or previous.effective_at is not null or effective is null or effective <= clock_timestamp()
          or exists(select from favored_legal.documents d where d.slug=previous.slug and d.effective_at>=effective) then
          raise exception 'Schedule an approved version after the current publication.' using errcode='22023';
        end if;
        -- Serialize concurrent scheduling for a document family and check again under the lock.
        perform pg_advisory_xact_lock(hashtext('favored_legal:'||previous.slug));
        if exists(select from favored_legal.documents d where d.slug=previous.slug and d.effective_at>=effective) then
          raise exception 'Choose a later publication date.' using errcode='22023';
        end if;
        update favored_legal.documents set effective_at=effective,material=coalesce((payload->>'material')::boolean,false) where id=target;
      else
        if previous.effective_at is null or previous.effective_at<=clock_timestamp() then
          raise exception 'Only a future publication can be withdrawn.' using errcode='22023';
        end if;
        update favored_legal.documents set effective_at=null,material=false
          where id=target and effective_at>clock_timestamp();
        if not found then raise exception 'Publication already began.' using errcode='22023'; end if;
      end if;
    elsif command in ('lookup','export') then
      target:=(payload->>'account')::uuid;
      select coalesce(jsonb_agg(a),'[]') into result from (
        select a.*,d.slug,d.version,d.title,d.effective_at,
          case when command='export' then d.body end as body
        from favored_legal.acceptances a join favored_legal.documents d on d.id=a.document_id
        where a.account_id=target order by a.accepted_at desc,a.document_id limit 500
      ) a;
    else
      raise exception 'Unknown legal operation.' using errcode='22023';
    end if;
  end if;
  insert into trust_ops.audit(actor_id,action,subject,reason) values (uid,'legal.'||command,target::text,audited_reason);
  return coalesce(result,jsonb_build_object('id',target));
end $$;
revoke execute on function public.favored_legal_staff(text,jsonb) from public,anon;
grant execute on function public.favored_legal_staff(text,jsonb) to authenticated;

-- Prevent publication of configured penalties that lack an approved V1 collection process.
-- Published historical versions remain available as evidence.
create function favored_legal.check_stylist_publication() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.terms ?| array['late_fee_cents','reschedule_fee_cents'] then
    raise exception 'Additional late and rescheduling fees are unavailable for new policy versions.' using errcode='22023';
  end if;
  return new;
end $$;
create trigger favored_legal_policy_publication before insert on booking_engine.stylist_policy_versions
for each row execute function favored_legal.check_stylist_publication();

-- Require the same evidence through the underlying booking entry points. Finalization
-- of an already authorized instant payment stays independent of later publications.
create function favored_legal.acceptance_complete(uid uuid, scope text, subject uuid,
  place uuid default '00000000-0000-0000-0000-000000000000', declared_authority text default 'none')
returns boolean language sql stable set search_path='' as $$
  select not exists (select from favored_legal.requirements(scope) d where not exists (
    select from favored_legal.acceptances a where a.document_id=d.id and a.account_id=uid
      and a.context=scope and a.subject_id=subject and a.place_id=place and a.authority=declared_authority
  ));
$$;

create function favored_legal.require_acceptance(uid uuid, scope text, subject uuid,
  place uuid default '00000000-0000-0000-0000-000000000000', declared_authority text default 'none')
returns void language plpgsql set search_path='' as $$
begin
  if not favored_legal.acceptance_complete(uid,scope,subject,place,declared_authority) then
    raise exception 'Current Favored agreements require acceptance.' using errcode='42501';
  end if;
end $$;

create function favored_legal.check_stylist_entry() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or (new.status='published' and old.status is distinct from new.status) then
    perform favored_legal.require_acceptance(new.owner_id,'stylist',new.owner_id);
  end if;
  return new;
end $$;
create trigger favored_legal_stylist_entry before insert or update of status on public.businesses
for each row execute function favored_legal.check_stylist_entry();

create function favored_legal.check_individual_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind in ('accepted','rescheduled') and exists(select from public.booking_requests r
    where r.id=new.request_id and new.actor_id=r.customer_id and not r.instant_checkout) then
    perform favored_legal.require_acceptance(new.actor_id,'individual',new.request_id);
  end if;
  return new;
end $$;
create trigger favored_legal_individual_quote before insert on public.booking_events
for each row execute function favored_legal.check_individual_acceptance();

create function favored_legal.check_instant_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform favored_legal.require_acceptance(new.customer_id,'instant',new.id);
  return new;
end $$;
create trigger favored_legal_instant before insert on public.booking_requests
for each row when (new.instant_checkout) execute function favored_legal.check_instant_acceptance();

create function favored_legal.check_individual_payment() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot stripe_sandbox.snapshots; instant boolean;
begin
  select * into snapshot from stripe_sandbox.snapshots where id=new.snapshot_id;
  select instant_checkout into instant from public.booking_requests where id=snapshot.booking_id;
  if instant and new.phase='deposit' and
    favored_legal.acceptance_complete(snapshot.customer_id,'instant',snapshot.booking_id) then
    return new;
  end if;
  perform favored_legal.require_acceptance(snapshot.customer_id,'individual-payment',snapshot.booking_id);
  return new;
end $$;
create trigger favored_legal_payment before insert on stripe_sandbox.checkouts
for each row execute function favored_legal.check_individual_payment();

create function favored_legal.check_group_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- An accepted amendment can also replace this pointer. Only the offered group
  -- quote uses the organizer's group-quote acceptance flow.
  if new.accepted_quote is distinct from old.accepted_quote and new.accepted_quote=old.offered_quote then
    perform favored_legal.require_acceptance(new.organizer_id,'group',new.id);
  end if;
  return new;
end $$;
create trigger favored_legal_group_quote before update of accepted_quote on group_ops.events
for each row execute function favored_legal.check_group_acceptance();

create function favored_legal.check_place_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
declare group_id uuid;
begin
  select event_id into group_id from group_ops.quotes where id=new.quote_id;
  perform favored_legal.require_acceptance(new.actor_id,'group',group_id,new.guest_id);
  return new;
end $$;
create trigger favored_legal_group_place before insert on group_pay.quote_consents
for each row execute function favored_legal.check_place_acceptance();

create function favored_legal.check_guardian() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform favored_legal.require_acceptance(new.actor_id,'guardian',new.event_id,new.guest_id,new.authority);
  return new;
end $$;
create trigger favored_legal_authority before insert or update of attested_at on group_pay.representatives
for each row execute function favored_legal.check_guardian();

create function favored_legal.check_group_payment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform favored_legal.require_acceptance(new.payer_id,'group-payment',new.event_id);
  return new;
end $$;
create trigger favored_legal_group_payment before insert on group_pay.checkouts
for each row execute function favored_legal.check_group_payment();
