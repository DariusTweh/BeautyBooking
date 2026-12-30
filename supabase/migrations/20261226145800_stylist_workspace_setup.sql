alter table public.businesses
  add column work_location_type text
    check (work_location_type in ('at_home', 'salon', 'mobile')),
  add column specialty text
    check (specialty in ('braiding', 'hair_styling', 'nails', 'lashes_brows', 'makeup', 'other'));

grant insert (work_location_type, specialty), update (work_location_type, specialty)
  on public.businesses to authenticated;
