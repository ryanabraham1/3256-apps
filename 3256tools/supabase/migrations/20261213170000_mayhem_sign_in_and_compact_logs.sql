-- "Sign in with 3256 Tools" for Mayhem desktop, and compacted (gzipped) robot-log uploads.
-- Like the other robot-log tables, only server routes (service role) may read or write these.
begin;

-- Laptops approved at /connect/mayhem are devices too: revocable, with a last-used time.
alter table public.robot_log_devices
  add column if not exists kind text not null default 'token' check (kind in ('token', 'sign-in')),
  add column if not exists created_by text check (created_by is null or length(created_by) <= 320),
  add column if not exists created_by_name text check (created_by_name is null or length(created_by_name) <= 200);

-- Single-use approval codes (OAuth authorization code + PKCE). Only a SHA-256 of each code is
-- stored; it is exchanged at /api/robot-logs/token within five minutes, once.
create table if not exists public.robot_log_auth_codes (
  code_hash text primary key check (code_hash ~ '^[a-f0-9]{64}$'),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  redirect_uri text not null check (redirect_uri ~ '^http://127\.0\.0\.1:[0-9]{4,5}/callback$'),
  device_name text not null check (length(device_name) between 1 and 60),
  email text not null check (length(email) <= 320),
  name text not null check (length(name) <= 200),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.robot_log_auth_codes enable row level security;
revoke all on public.robot_log_auth_codes from anon, authenticated;
grant select, insert, update, delete on public.robot_log_auth_codes to service_role;
create index if not exists robot_log_auth_codes_expires_idx on public.robot_log_auth_codes (expires_at);

-- Uploads are stored gzipped, and Mayhem uploads a compacted copy of the recording.
-- size stays the size of the stored WPILOG once unpacked; sha256 its hash.
alter table public.robot_logs
  add column if not exists stored_size bigint check (stored_size is null or stored_size between 12 and 262144000),
  add column if not exists encoding text not null default 'identity' check (encoding in ('identity', 'gzip')),
  add column if not exists source_sha256 text check (source_sha256 is null or source_sha256 ~ '^[a-f0-9]{64}$'),
  add column if not exists source_size bigint check (source_size is null or source_size > 0);
create index if not exists robot_logs_source_idx on public.robot_logs (source_sha256) where source_sha256 is not null;

commit;
