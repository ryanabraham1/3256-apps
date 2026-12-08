-- Test data for the end-to-end tests. Runs only on the local Supabase that
-- `npm run test:e2e` starts in Docker (see e2e/README.md), after every migration.
-- Never run this against the hosted project: it lives in e2e/, which is never
-- linked or pushed, and it only adds fake rows.
--
-- The test user signs in with a password. That only works here: the hosted
-- project signs people in with Google, and this account doesn't exist there.

-- ── Test user ────────────────────────────────────────────────────────────────
-- getWorkUser() needs a confirmed email and a Google identity, so the user gets
-- a fake Google identity as well as the email/password one the test signs in with.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
) values (
  '00000000-0000-0000-0000-000000000000',
  'e2e00000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated',
  'e2e-member@example.com',
  extensions.crypt('local-e2e-only', extensions.gen_salt('bf')),
  now(),
  '{"provider": "google", "providers": ["google", "email"]}',
  '{"full_name": "E2E Tester"}',
  now(), now(),
  '', '', '', '', '', '', '', ''
);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values
  (
    'e2e00000-0000-4000-8000-000000000001',
    'e2e00000-0000-4000-8000-000000000001',
    '{"sub": "e2e00000-0000-4000-8000-000000000001", "email": "e2e-member@example.com", "email_verified": true}',
    'email', now(), now(), now()
  ),
  (
    'e2e-fake-google-sub',
    'e2e00000-0000-4000-8000-000000000001',
    '{"sub": "e2e-fake-google-sub", "email": "e2e-member@example.com", "email_verified": true, "full_name": "E2E Tester"}',
    'google', now(), now(), now()
  );

-- On the team as a member (not an admin), then linked to a member row the way
-- the Google sign-in callback does it.
insert into public.work_access (email, role) values ('e2e-member@example.com', 'member');
select public.claim_work_account('e2e00000-0000-4000-8000-000000000001');

-- ── Cut plan data ────────────────────────────────────────────────────────────
-- One 1x1 aluminum box tube with a 1000 mm stick on the rack, and one tube part
-- In Progress that still needs both copies cut (2 x 200 mm), so the cut plan lays
-- it out on that stick with a "Mark cut" button.
insert into public.fab_materials (id, material, shape, system, dim_a_mm, dim_b_mm, wall_mm, full_length_mm) values
  ('e2e00000-0000-4000-8000-0000000000a1', '6061 Aluminum', 'box_tube', 'in', 25.4, 25.4, 1.5875, 1828.8);

insert into public.fab_pieces (id, material_id, length_mm) values
  ('e2e00000-0000-4000-8000-0000000000b1', 'e2e00000-0000-4000-8000-0000000000a1', 1000);

insert into public.fab_parts (id, name, kind, status, quantity, cut_qty, material_id, material_locked, material_text, size_l_mm, size_w_mm, size_t_mm, bot) values
  ('e2e00000-0000-4000-8000-0000000000c1', 'E2E spacer tube', 'tube', 'in_progress', 2, 0,
   'e2e00000-0000-4000-8000-0000000000a1', true, '6061 Aluminum', 200, 25.4, 25.4, 'E2E bot');

-- ── Tutorial data ────────────────────────────────────────────────────────────
-- A little more for the tutorials to point at (e2e/tutorials.test.mjs): two
-- batteries for the battery board and two bought parts for the COTS BOM.
insert into public.batteries (id, name, brand_model, capacity_ah, state) values
  ('e2e00000-0000-4000-8000-0000000000d1', 'E2E-01', 'Test battery', 18, 'ready'),
  ('e2e00000-0000-4000-8000-0000000000d2', 'E2E-02', 'Test battery', 18, 'charging');

insert into public.fab_parts (id, name, kind, quantity, cots_status, vendor, part_number, unit_price, bot) values
  ('e2e00000-0000-4000-8000-0000000000e1', 'E2E test motor', 'cots', 2, 'needed', 'Test vendor', 'E2E-MOTOR', 10, 'E2E bot'),
  ('e2e00000-0000-4000-8000-0000000000e2', 'E2E test bearing', 'cots', 4, 'have', 'Test vendor', 'E2E-BEARING', 1, 'E2E bot');

-- ── Work project navigation ──────────────────────────────────────────────────
insert into public.work_items (id, kind, title, data) values
  ('e2e00000-0000-4000-8000-0000000000a2', 'project', 'E2E intake project', '{"status":"Planned"}'),
  ('e2e00000-0000-4000-8000-0000000000a3', 'issue', 'E2E check roller clearance',
   '{"status":"Todo","project":"e2e00000-0000-4000-8000-0000000000a2"}');
