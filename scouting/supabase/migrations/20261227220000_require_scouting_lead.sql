-- Lead-only actions are refused by the server too, not just hidden in the app.
-- A device is a lead when its 3256 Tools sign-in said so (scout_sign_in.is_lead).
--
--   * RPCs behind the Lead Dashboard start with require_lead (HTTP 403, code PT403).
--   * Picklist writes and roster deletes go straight to their tables, so restrictive
--     policies cover them. Everyone signed in can still read both.
--   * Board images and Ryan's Board channels are lead-only as well.
--
-- Scouting, pit reports, QR transfer and all reading stay open to anyone signed in.
-- service_role (Edge Functions, webhooks, the Auto-Scout worker) and direct database
-- connections (migrations, psql) are unaffected.

create or replace function public.is_lead()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.scout_sign_in s where s.auth_uid = auth.uid() and s.is_lead
  );
$$;

revoke all on function public.is_lead() from public;
grant execute on function public.is_lead() to anon, authenticated, service_role;

-- Returns true so policies can use it: raising says why, where a plain false would
-- make an update quietly match no rows.
create or replace function public.require_lead()
returns boolean
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
  -- Data API requests always connect as authenticator, whatever role they then take.
  if session_user = 'authenticator'
    and coalesce(auth.role(), '') <> 'service_role'
    and not public.is_lead()
  then
    raise sqlstate 'PT403' using
      message = 'Only scouting leads can do this. An admin can turn on Scouting lead for you in 3256 Tools, then sign in again.',
      detail = 'not_lead';
  end if;
  return true;
end;
$$;

revoke all on function public.require_lead() from public;
grant execute on function public.require_lead() to anon, authenticated, service_role;

-- Add the check as the first statement of each function, keeping the rest as it is.
-- A later migration that replaces one of these must keep `perform public.require_lead();`
-- (tests/functions/requireSignIn.test.ts checks).
do $$
declare
  v_names constant text[] := array[
    'autoscout_cancel',
    'autoscout_enqueue',
    'autoscout_send_command',
    'delete_event',
    'delete_roster_scouter',
    'seed_event_scouts_from_roster',
    'set_active_event',
    'set_assignments',
    'set_pit_assignments',
    'set_roster_hidden',
    'upsert_board_records',
    'upsert_matchup_note',
    'upsert_strategy_canvas'
  ];
  v_name text;
  f record;
  v_def text;
begin
  foreach v_name in array v_names loop
    if not exists (
      select 1 from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname = v_name
    ) then
      raise exception 'lead-only function % is missing', v_name;
    end if;
    for f in
      select p.oid, p.prosrc from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname = v_name
    loop
      continue when position('public.require_lead()' in f.prosrc) > 0;
      -- The first line that is just "begin" opens the function's body.
      v_def := regexp_replace(
        pg_get_functiondef(f.oid),
        '(\n[ \t]*begin[ \t]*\r?\n)',
        E'\\1  perform public.require_lead();\n',
        'i'
      );
      execute v_def;
      if not exists (
        select 1 from pg_proc p
        where p.oid = f.oid and position('public.require_lead()' in p.prosrc) > 0
      ) then
        raise exception 'could not add the lead check to %', f.oid::regprocedure;
      end if;
    end loop;
  end loop;
end;
$$;

drop policy if exists require_lead_insert on public.picklist;
drop policy if exists require_lead_update on public.picklist;
drop policy if exists require_lead_delete on public.picklist;
create policy require_lead_insert on public.picklist
  as restrictive for insert to anon, authenticated
  with check ((select public.require_lead()));
create policy require_lead_update on public.picklist
  as restrictive for update to anon, authenticated
  using ((select public.require_lead())) with check ((select public.require_lead()));
create policy require_lead_delete on public.picklist
  as restrictive for delete to anon, authenticated
  using ((select public.require_lead()));

drop policy if exists require_lead_delete on public.scouter_roster;
create policy require_lead_delete on public.scouter_roster
  as restrictive for delete to anon, authenticated
  using ((select public.require_lead()));

-- Storage and Realtime don't connect as authenticator, so these ask is_lead directly.
drop policy if exists board_assets_insert on storage.objects;
drop policy if exists board_assets_update on storage.objects;
create policy board_assets_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'board-assets' and (select public.is_lead()));
create policy board_assets_update on storage.objects
  for update to authenticated
  using (bucket_id = 'board-assets' and (select public.is_lead()))
  with check (bucket_id = 'board-assets' and (select public.is_lead()));

drop policy if exists board_channel_read on realtime.messages;
drop policy if exists board_channel_write on realtime.messages;
create policy board_channel_read on realtime.messages
  for select to authenticated
  using ((select realtime.topic()) like 'board:%' and (select public.is_lead()));
create policy board_channel_write on realtime.messages
  for insert to authenticated
  with check ((select realtime.topic()) like 'board:%' and (select public.is_lead()));

notify pgrst, 'reload schema';
