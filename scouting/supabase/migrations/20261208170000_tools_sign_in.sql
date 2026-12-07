-- Scouts and leads sign in with their 3256 Tools account instead of picking a name
-- or typing the lead PIN. 3256 Tools signs a short-lived token; the tools-sign-in
-- Edge Function checks it and calls complete_tools_sign_in, which records the
-- name this device (anonymous auth.uid) may scout as. select_scouter now refuses
-- any other name.

-- One row per device: the name it signed in as and whether it is a lead.
create table public.scout_sign_in (
  auth_uid uuid primary key,
  name text not null check (btrim(name) <> '' and length(name) <= 128),
  is_lead boolean not null default false,
  signed_in_at timestamptz not null default now()
);

-- Each token works once.
create table public.tools_sign_in_token (
  jti text primary key check (length(jti) between 16 and 64),
  expires_at timestamptz not null
);

alter table public.scout_sign_in enable row level security;
alter table public.tools_sign_in_token enable row level security;
revoke all on table public.scout_sign_in, public.tools_sign_in_token
  from anon, authenticated, service_role;

create or replace function public.complete_tools_sign_in(
  p_auth_uid uuid,
  p_name text,
  p_is_lead boolean,
  p_jti text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text := btrim(p_name);
begin
  if p_auth_uid is null or v_name = '' or length(v_name) > 128 then
    raise exception 'invalid sign-in' using errcode = '22023';
  end if;
  delete from public.tools_sign_in_token where expires_at < now() - interval '1 day';
  insert into public.tools_sign_in_token (jti, expires_at)
  values (p_jti, p_expires_at);  -- unique: a replayed token fails here

  -- Keep the roster's spelling when the name is already there; bring a hidden
  -- scouter back, since they are actively signing in.
  insert into public.scouter_roster (name) values (v_name)
  on conflict ((lower(name))) do update set hidden = false;
  select r.name into v_name from public.scouter_roster r where lower(r.name) = lower(v_name);

  insert into public.scout_sign_in (auth_uid, name, is_lead, signed_in_at)
  values (p_auth_uid, v_name, coalesce(p_is_lead, false), now())
  on conflict (auth_uid) do update
    set name = excluded.name, is_lead = excluded.is_lead, signed_in_at = now();
end;
$$;

revoke all on function public.complete_tools_sign_in(uuid, text, boolean, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.complete_tools_sign_in(uuid, text, boolean, text, timestamptz)
  to service_role;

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
