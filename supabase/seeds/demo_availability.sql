-- Fictional studio schedules for local booking previews.
insert into public.availability_rules (business_id, weekday, opens, closes)
select b.id, weekday, 9 * 60, 19 * 60
from public.businesses b
cross join generate_series(0, 6) as days(weekday)
where b.is_demo and b.id in (
  '9b000000-0000-4000-8000-000000000001',
  '9b000000-0000-4000-8000-000000000002'
)
on conflict (business_id, weekday, opens, closes) do nothing;
