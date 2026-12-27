-- Attendance app: admins choose who may see and manage attendance there. 'all' is the
-- whole team, a subteam name is that roster only, null is no access. It rides in the
-- sign-in token 3256 Tools hands the attendance app (app/attendance/sign-in). The names
-- match lib/attendance-leads.ts and LEAD_GROUPS in the attendance app.
alter table public.work_access
  add column if not exists attendance_lead text
  check (attendance_lead in ('all', 'Design', 'Fab', 'Software', 'Electrical', 'Business'));
