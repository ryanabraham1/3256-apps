-- Everything in scouting needs a 3256 Tools sign-in, enforced by the server and
-- not just the app's sign-in wall. A device counts as signed in once
-- complete_tools_sign_in has recorded its auth.uid in scout_sign_in.
--
--   * REST reads, writes and every RPC: require_sign_in runs before each Data API
--     request and refuses it (HTTP 401, code PT401). An error, rather than RLS
--     quietly returning no rows, keeps devices from replacing their offline copy
--     with nothing.
--   * Realtime and Storage don't run that check, so restrictive policies cover
--     them (and back up the tables).
--
-- service_role (Edge Functions, webhooks, the Auto-Scout worker) is unaffected.

create or replace function public.is_signed_in()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select 1 from public.scout_sign_in s where s.auth_uid = auth.uid());
$$;

revoke all on function public.is_signed_in() from public;
grant execute on function public.is_signed_in() to anon, authenticated, service_role;

-- Not security definer: current_user must be the caller's role.
create or replace function public.require_sign_in()
returns void
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
  if current_user = 'anon' then
    -- No session on this request. The app must not take this for "signed out": it
    -- also happens when a signed-in device couldn't refresh its session.
    raise sqlstate 'PT401' using
      message = 'Sign in with 3256 Tools to use scouting.', detail = 'no_session';
  elsif current_user = 'authenticated' and not public.is_signed_in() then
    raise sqlstate 'PT401' using
      message = 'Sign in with 3256 Tools to use scouting.', detail = 'not_signed_in';
  end if;
end;
$$;

revoke all on function public.require_sign_in() from public;
grant execute on function public.require_sign_in() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.require_sign_in';
notify pgrst, 'reload config';

-- Restrictive: must pass as well as each table's own policies.
do $$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  loop
    execute format('alter table public.%I enable row level security', t.relname);
    execute format('drop policy if exists require_tools_sign_in on public.%I', t.relname);
    execute format(
      'create policy require_tools_sign_in on public.%I as restrictive for all '
      'to anon, authenticated using ((select public.is_signed_in())) '
      'with check ((select public.is_signed_in()))',
      t.relname
    );
  end loop;
end;
$$;

drop policy if exists require_tools_sign_in on storage.objects;
create policy require_tools_sign_in on storage.objects
  as restrictive for all to anon, authenticated
  using ((select public.is_signed_in()))
  with check ((select public.is_signed_in()));

-- Board images were readable by anyone with the link; the app now signs its URLs.
update storage.buckets set public = false where id = 'board-assets';

-- Ryan's Board shares cursors and live ink over a private channel (board:<key>).
drop policy if exists board_channel_read on realtime.messages;
drop policy if exists board_channel_write on realtime.messages;
create policy board_channel_read on realtime.messages
  for select to authenticated
  using ((select realtime.topic()) like 'board:%' and (select public.is_signed_in()));
create policy board_channel_write on realtime.messages
  for insert to authenticated
  with check ((select realtime.topic()) like 'board:%' and (select public.is_signed_in()));
