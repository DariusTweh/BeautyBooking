-- Fictional business owners are inert seed records with no password or provider identity.
insert into auth.users (id, aud, role, email)
values
  ('9a000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'mara@demo.example.test'),
  ('9a000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'sol@demo.example.test'),
  ('9a000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'iman@demo.example.test'),
  ('9a000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'noor@demo.example.test'),
  ('9a000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'nia@demo.example.test');

insert into public.businesses (id, owner_id, slug, name, professional_name, city, region, timezone, bio, visibility, status, is_demo)
values
  ('9b000000-0000-4000-8000-000000000001', '9a000000-0000-4000-8000-000000000001', 'desert-braid-studio',
    'Desert Braid Studio', 'Mara Vale', 'Las Vegas', 'NV', 'America/Los_Angeles',
    'A fictional studio menu for knotless braids, natural textures and protective styles.', 'public', 'published', true),
  ('9b000000-0000-4000-8000-000000000002', '9a000000-0000-4000-8000-000000000002', 'desert-braid-studio-henderson',
    'Desert Braid Studio', 'Sol Arden', 'Henderson', 'NV', 'America/Los_Angeles',
    'A fictional natural-hair studio with a sample service menu.', 'marketplace_opt_in', 'published', true),
  ('9b000000-0000-4000-8000-000000000003', '9a000000-0000-4000-8000-000000000003', 'private-texture-room',
    'Private Texture Room', 'Iman Sage', 'Las Vegas', 'NV', 'America/Los_Angeles', '', 'invite_only', 'published', true),
  ('9b000000-0000-4000-8000-000000000004', '9a000000-0000-4000-8000-000000000004', 'quiet-comb-studio',
    'Quiet Comb Studio', 'Noor Linden', 'Las Vegas', 'NV', 'America/Los_Angeles', '', 'public', 'draft', true),
  ('9b000000-0000-4000-8000-000000000005', '9a000000-0000-4000-8000-000000000005', 'linen-mirror-studio',
    'Linen Mirror Studio', 'Nia Moss', 'Las Vegas', 'NV', 'America/Los_Angeles', '', 'public', 'suspended', true);

insert into public.services (business_id, name, description, duration_minutes, labor_cents, materials_cents, active)
values
  ('9b000000-0000-4000-8000-000000000001', 'Medium knotless braids', 'Mid-back length with braiding hair included.', 240, 18000, 2500, true),
  ('9b000000-0000-4000-8000-000000000001', 'Two-strand twists', 'A sample menu item for natural hair.', 90, 8500, 0, true),
  ('9b000000-0000-4000-8000-000000000001', 'Seasonal sample service', '', 45, 5000, 0, false),
  ('9b000000-0000-4000-8000-000000000002', 'Wash and twist', '', 90, 7500, 500, true),
  ('9b000000-0000-4000-8000-000000000003', 'Private sample service', '', 90, 8000, 0, true),
  ('9b000000-0000-4000-8000-000000000004', 'Draft sample service', '', 90, 8000, 0, true),
  ('9b000000-0000-4000-8000-000000000005', 'Suspended sample service', '', 90, 8000, 0, true);
