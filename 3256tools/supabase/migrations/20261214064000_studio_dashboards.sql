-- Only 3256 Tools server routes have access. The owner comes from verified team sign-in.
create table public.studio_dashboards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  layout jsonb not null check (jsonb_typeof(layout) = 'object' and octet_length(layout::text) <= 262144),
  shared boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
create index studio_dashboards_owner on public.studio_dashboards(owner_id, updated_at desc);
alter table public.studio_dashboards enable row level security;
revoke all on public.studio_dashboards from public, anon, authenticated;
grant select, insert, update, delete on public.studio_dashboards to service_role;
