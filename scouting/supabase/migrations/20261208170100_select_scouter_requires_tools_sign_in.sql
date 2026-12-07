-- select_scouter only accepts the name this device signed in as with 3256 Tools
-- (scout_sign_in, 20261207234738_tools_sign_in). Kept separate so the sign-in
-- tables can ship before devices are required to use them.

-- select_scouter, unchanged from 20260710192440 except the sign-in check.
create or replace function public.select_scouter(
  p_event_key text,
  p_name text
)
returns public.scout
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(p_name);
  v_scout public.scout;
  v_uid_lock bigint;
  v_name_lock bigint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock_shared(
    hashtextextended('event_write:' || coalesce(p_event_key, ''), 0)
  );
  if not exists (
    select 1 from public.event e where e.event_key = p_event_key
  ) then
    raise exception 'event not found' using errcode = '23503';
  end if;
  if v_name = '' or length(v_name) > 128 then
    raise exception 'scouter name must contain 1 to 128 characters'
      using errcode = '22023';
  end if;
  -- Scouts sign in through 3256 Tools (tools-sign-in Edge Function); a device may
  -- only become the name it signed in as.
  if not exists (
    select 1 from public.scout_sign_in b
    where b.auth_uid = v_uid and lower(btrim(b.name)) = lower(v_name)
  ) then
    raise exception 'sign in with 3256 Tools to scout as %', v_name
      using errcode = '42501';
  end if;

  v_uid_lock := hashtextextended(
    'select_scouter_uid:' || p_event_key || ':' || v_uid::text,
    0
  );
  v_name_lock := hashtextextended(
    'scout_name:' || p_event_key || ':' || lower(v_name),
    0
  );
  perform pg_advisory_xact_lock(least(v_uid_lock, v_name_lock));
  if v_uid_lock <> v_name_lock then
    perform pg_advisory_xact_lock(greatest(v_uid_lock, v_name_lock));
  end if;

  update public.scout
  set auth_uid = gen_random_uuid()
  where event_key = p_event_key
    and auth_uid = v_uid
    and lower(btrim(display_name)) <> lower(v_name);

  select * into v_scout
  from public.scout s
  where s.event_key = p_event_key
    and lower(btrim(s.display_name)) = lower(v_name)
  for update;

  if v_scout.id is null then
    insert into public.scout (event_key, display_name, auth_uid)
    values (p_event_key, v_name, v_uid)
    returning * into v_scout;
  else
    update public.scout
    set auth_uid = v_uid, display_name = v_name
    where id = v_scout.id
    returning * into v_scout;
  end if;

  insert into public.profile (auth_uid) values (v_uid)
  on conflict (auth_uid) do nothing;
  return v_scout;
end;
$$;


revoke all on function public.select_scouter(text, text) from public;
grant execute on function public.select_scouter(text, text)
  to anon, authenticated, service_role;
