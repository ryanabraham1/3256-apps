-- Scouting accounts come only from 3256 Tools. Clears the name-picker era
-- accounts and stops anything but a 3256 Tools sign-in from adding a name.
--
-- Report history is kept: a `scout` row that owns match or pit reports or
-- assignments stays, so past events still show who scouted what. What goes:
--   * roster names nobody has signed in with through 3256 Tools (they come back,
--     spelled as 3256 Tools has them, the first time that person signs in);
--   * empty `scout` rows (no reports, no assignments) for names that haven't
--     signed in through 3256 Tools;
--   * every device binding left over from the name picker, so no device is still
--     scouting as a name it picked instead of signing in.

-- 1. Old roster names.
delete from public.scouter_roster r
where not exists (
  select 1 from public.scout_sign_in s where lower(btrim(s.name)) = lower(btrim(r.name))
);

-- 2. Empty old scout rows.
delete from public.scout sc
where not exists (select 1 from public.scout_sign_in s where s.auth_uid = sc.auth_uid)
  and not exists (select 1 from public.match_scouting_report m where m.scout_id = sc.id)
  and not exists (select 1 from public.pit_scouting_report p where p.author_scout_id = sc.id)
  and not exists (select 1 from public.assignment a where a.scout_id = sc.id)
  and not exists (select 1 from public.pit_assignment pa where pa.scout_id = sc.id);

-- 3. Unbind devices that never signed in with 3256 Tools. select_scouter binds a
-- device back to its name (and its history) once it signs in.
update public.scout sc
set auth_uid = gen_random_uuid()
where not exists (select 1 from public.scout_sign_in s where s.auth_uid = sc.auth_uid);

-- 4. Only complete_tools_sign_in (security definer) adds roster names. Leads can
-- still see, hide and delete them.
drop policy if exists scouter_roster_all on public.scouter_roster;
drop policy if exists scouter_roster_read on public.scouter_roster;
drop policy if exists scouter_roster_delete on public.scouter_roster;
create policy scouter_roster_read on public.scouter_roster
  for select to anon, authenticated using (true);
create policy scouter_roster_delete on public.scouter_roster
  for delete to anon, authenticated using (true);
revoke insert, update on table public.scouter_roster from anon, authenticated;

-- set_roster_hidden used to add a missing name; now it only changes names that
-- are already on the roster.
create or replace function public.set_roster_hidden(p_name text, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.scouter_roster set hidden = p_hidden where lower(name) = lower(btrim(p_name));
end;
$$;
-- create or replace keeps the existing grants (anon, authenticated).
