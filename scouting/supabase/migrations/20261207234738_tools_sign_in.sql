-- Scouts and leads sign in with their 3256 Tools account instead of picking a name
-- or typing the lead PIN. 3256 Tools signs a short-lived token; the tools-sign-in
-- Edge Function checks it and calls complete_tools_sign_in, which records the
-- name this device (anonymous auth.uid) may scout as. The next migration makes
-- select_scouter refuse any other name.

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
