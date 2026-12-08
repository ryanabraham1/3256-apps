-- Scouting app: admins mark who may open the scouting lead dashboard. The flag rides
-- in the sign-in token 3256 Tools hands the scouting app (app/scouting/sign-in).
alter table public.work_access
  add column if not exists scouting_lead boolean not null default false;
