create function public.import_service_menu(menu jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare business uuid; added integer;
begin
  select id into business from public.businesses where owner_id=booking_engine.actor() and status<>'suspended' for update;
  if business is null then raise exception 'The stylist workspace is unavailable.' using errcode='42501'; end if;
  if jsonb_typeof(menu) is distinct from 'array' then
    raise exception 'Use a validated list of services.' using errcode='22023';
  end if;
  if jsonb_array_length(menu) not between 1 and 100 or exists (
    select from jsonb_to_recordset(menu) as row(name text,cents integer,minutes integer)
    where name is null or char_length(btrim(name)) not between 1 and 100 or name ~ '[[:cntrl:]]'
      or cents is null or cents not between 0 and 9999999
      or minutes is null or minutes not between 5 and 1440
  ) then raise exception 'Check the service name, price and duration.' using errcode='22023'; end if;

  with rows as (
    select row.*, lower(regexp_replace(btrim(row.name),'[[:space:]]+',' ','g')) as name_key
    from rows from (jsonb_to_recordset(menu) as (name text,cents integer,minutes integer))
      with ordinality as row(name,cents,minutes,position)
  ), deduped as (
    select distinct on (name_key) name,cents,minutes,name_key,position from rows order by name_key,position
  )
  insert into public.services(business_id,name,labor_cents,materials_cents,duration_minutes,booking_mode,active)
  select business,btrim(i.name),i.cents,0,i.minutes,'request',true from deduped i
  where not exists(select from public.services s where s.business_id=business
    and lower(regexp_replace(btrim(s.name),'[[:space:]]+',' ','g'))=i.name_key)
  order by i.position;
  get diagnostics added=row_count;
  return added;
end $$;

revoke execute on function public.import_service_menu(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.import_service_menu(jsonb) to authenticated;
