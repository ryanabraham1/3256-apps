-- When TBA changes who is in a match, scouts kept being sent to the old team and
-- their report was then rejected. An assignment is a seat (alliance + station), so
-- its team follows the match row, whichever import, reconcile or webhook wrote it.
--
-- * An unknown (null) or unchanged station leaves its assignment alone.
-- * assignment_batch_revision is not advanced. It guards who scouts which seat,
--   which this never changes; advancing it would make a lead's open board report
--   that another lead had published.
-- * Locked rows are skipped, not waited for: set_assignments locks assignment rows
--   and then the match row, so waiting here could deadlock a match result write.
--   The publish already checks its seats against the match itself.
-- * security definer because service_role, which writes match, has no privileges on
--   assignment.
create or replace function public.sync_assignment_teams_from_match()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  with changed as (
    select a.id, seat.team
    from (values
      ('red', 1, old.red1, new.red1),
      ('red', 2, old.red2, new.red2),
      ('red', 3, old.red3, new.red3),
      ('blue', 1, old.blue1, new.blue1),
      ('blue', 2, old.blue2, new.blue2),
      ('blue', 3, old.blue3, new.blue3)
    ) as seat(alliance_color, station, old_team, team)
    join public.assignment a
      on a.match_key = new.match_key
     and a.event_key = new.event_key
     and a.alliance_color = seat.alliance_color
     and a.station = seat.station
    where seat.team is not null
      and seat.team is distinct from seat.old_team
      and a.target_team_number <> seat.team
    for no key update of a skip locked
  )
  update public.assignment a
  set target_team_number = changed.team
  from changed
  where a.id = changed.id;
  return null;
end;
$$;

revoke all on function public.sync_assignment_teams_from_match()
  from public, anon, authenticated;

drop trigger if exists trg_match_sync_assignment_teams on public.match;
create trigger trg_match_sync_assignment_teams
after update on public.match
for each row
when (
  (old.red1, old.red2, old.red3, old.blue1, old.blue2, old.blue3)
  is distinct from
  (new.red1, new.red2, new.red3, new.blue1, new.blue2, new.blue3)
)
execute function public.sync_assignment_teams_from_match();
