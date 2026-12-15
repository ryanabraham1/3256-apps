-- Folders for the team's robot logs: an optional name on each recording, with "/" for nesting
-- ("Week 2/Quals"). Unfiled recordings have no folder. Additive: code from before folders ignores
-- the column. Like the other robot-log objects, only server routes (service role) use these.
begin;

alter table public.robot_logs
  add column if not exists folder text
    constraint robot_logs_folder_check check (
      folder is null
      or (length(folder) between 1 and 80 and folder !~ '(^\s|\s$|^/|/$|//|\s/|/\s|[[:cntrl:]])')
    );

-- Opening a folder lists its recordings newest first.
create index if not exists robot_logs_folder_created_idx
  on public.robot_logs (folder, created_at desc)
  where status = 'ready' and folder is not null;

-- Every folder in use and how many ready recordings are directly in it.
create or replace function public.robot_log_folders()
returns table (folder text, logs bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.folder, count(*)
  from public.robot_logs l
  where l.status = 'ready' and l.folder is not null
  group by l.folder
  order by l.folder
$$;

-- Renames a folder and the folders inside it, in one statement; a null new name unfiles their
-- recordings (deleting the folder, never the recordings). Returns how many recordings moved.
create or replace function public.rename_robot_log_folder(old_name text, new_name text)
returns bigint
language sql
volatile
security invoker
set search_path = ''
as $$
  with moved as (
    update public.robot_logs l
    set folder = case when new_name is null then null else new_name || substr(l.folder, length(old_name) + 1) end
    where l.folder = old_name or starts_with(l.folder, old_name || '/')
    returning 1
  )
  select count(*) from moved
$$;

revoke all on function public.robot_log_folders() from public, anon, authenticated;
revoke all on function public.rename_robot_log_folder(text, text) from public, anon, authenticated;
grant execute on function public.robot_log_folders() to service_role;
grant execute on function public.rename_robot_log_folder(text, text) to service_role;

commit;
