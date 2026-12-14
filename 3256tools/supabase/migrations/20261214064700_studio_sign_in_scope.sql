-- Bind dashboard permission to the verified account present at approval. Old uploads and device tokens stay log-only.
alter table public.robot_log_auth_codes add column dashboard_user_id uuid references auth.users(id) on delete set null;
alter table public.robot_log_devices add column dashboard_user_id uuid references auth.users(id) on delete set null;
