-- Shared robot-log analyses: the first teammate to open a library log saves its analysis summary here, so
-- everyone else sees its health and power without downloading the log (Supabase egress). One row per log
-- and analysis version (lib/robot-logs/shared.ts SHARED_VERSION); rows from older versions are ignored and
-- go with their log. Like the other robot-log tables, only server routes (service role) read or write it.
begin;
create table if not exists public.robot_log_analyses (
  sha256 text not null references public.robot_logs (sha256) on delete cascade,
  version text not null check (length(version) between 1 and 64),
  errors integer not null check (errors >= 0),
  warnings integer not null check (warnings >= 0),
  min_voltage double precision,
  duration double precision not null check (duration >= 0),
  summary jsonb not null,
  created_at timestamptz not null default now(),
  primary key (sha256, version)
);
alter table public.robot_log_analyses enable row level security;
revoke all on public.robot_log_analyses from anon, authenticated;
grant select, insert, update, delete on public.robot_log_analyses to service_role;
commit;
