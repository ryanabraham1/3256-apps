-- Reversible edits for the agent account (docs/agent.md).
--
-- `npm run agent -- dev` starts a local dev server whose service-role client sends the header
-- `x-agent-session: agent` with every request (lib/supabase.ts; never in production). A trigger
-- on every public table records each row that request writes in agent_changes, before and
-- after. agent_undo() puts those rows back, newest first, and skips any row someone else has
-- changed since. Writes from anyone else carry no header and are never logged.

create table if not exists public.agent_changes (
  id bigserial primary key,
  at timestamptz not null default now(),
  table_name text not null,
  op text not null check (op in ('INSERT', 'UPDATE', 'DELETE')),
  pk jsonb not null,
  old_row jsonb,
  new_row jsonb,
  undone_at timestamptz,
  undo_result text
);
create index if not exists agent_changes_open on public.agent_changes (id) where undone_at is null;
alter table public.agent_changes enable row level security; -- no policies: service role only

/** True while the current request came from the agent's dev server (and isn't an undo). */
create or replace function public.agent_request() returns boolean
language plpgsql stable set search_path = public as $$
declare
  h jsonb;
begin
  if coalesce(current_setting('app.agent_undo', true), '') = 'on' then return false; end if;
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return false;
  end;
  return coalesce(h ->> 'x-agent-session', '') = 'agent';
end $$;

create or replace function public.agent_log_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  key jsonb;
begin
  if not public.agent_request() then return null; end if;
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  select jsonb_object_agg(a.attname, r -> a.attname::text) into key
  from pg_index i
  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
  where i.indrelid = tg_relid and i.indisprimary;
  insert into public.agent_changes (table_name, op, pk, old_row, new_row)
  values (
    tg_table_name, tg_op, key,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return null;
end $$;

/** Puts the logging trigger on every public table with a primary key (new tables too). */
create or replace function public.agent_track_tables() returns integer
language plpgsql security definer set search_path = public as $$
declare
  t record;
  n integer := 0;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind = 'r' and c.relname <> 'agent_changes'
      and exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary)
  loop
    execute format('drop trigger if exists agent_log on public.%I', t.relname);
    execute format(
      'create trigger agent_log after insert or update or delete on public.%I for each row execute function public.agent_log_change()',
      t.relname
    );
    n := n + 1;
  end loop;
  return n;
end $$;

select public.agent_track_tables();

/**
 * Undoes the agent's changes, newest first. Each row is only put back while it still looks
 * the way the agent left it (updated_at aside); otherwise someone changed it since, so it's skipped ("conflict"),
 * and so are the agent's older changes to that row. A row that can't go back yet because of a
 * foreign key is retried after the others. With dry_run, says what it would do.
 */
create or replace function public.agent_undo(dry_run boolean default false)
returns table (change_id bigint, table_name text, op text, pk jsonb, result text)
language plpgsql security definer set search_path = public as $$
declare
  c record;
  tbl regclass;
  cond text;
  cols text;
  rcols text;
  cur jsonb;
  blocked text[] := '{}';
  waiting bigint[];
  pass integer := 0;
  progress boolean;
  res text;
begin
  perform set_config('app.agent_undo', 'on', true);
  select array_agg(a.id order by a.id desc) into waiting from public.agent_changes a where a.undone_at is null;
  while coalesce(array_length(waiting, 1), 0) > 0 and pass < 6 loop
    pass := pass + 1;
    progress := false;
    for c in select a.* from public.agent_changes a where a.id = any (waiting) order by a.id desc loop
      res := null;
      tbl := to_regclass(format('public.%I', c.table_name));
      if tbl is null then
        res := 'skipped: table is gone';
      elsif (c.table_name || c.pk::text) = any (blocked) then
        res := 'conflict: a newer change to this row was kept';
      else
        select string_agg(format('t.%1$I is not distinct from r.%1$I', k), ' and ') into cond
        from jsonb_object_keys(c.pk) k;
        execute format('select to_jsonb(t) from %1$s t, jsonb_populate_record(null::%1$s, $1) r where %2$s', tbl, cond)
          into cur using c.pk;
        if c.op = 'INSERT' and cur is null then
          res := 'already gone';
        -- updated_at is left out: a table's own trigger restamps it, including when this puts a row back
        elsif c.op = 'DELETE' and (cur - 'updated_at') is not distinct from (c.old_row - 'updated_at') then
          res := 'already back';
        elsif (c.op = 'DELETE' and cur is not null) or (c.op <> 'DELETE' and (cur - 'updated_at') is distinct from (c.new_row - 'updated_at')) then
          res := 'conflict: changed since';
          blocked := blocked || (c.table_name || c.pk::text);
        elsif dry_run then
          res := case c.op when 'INSERT' then 'would delete' when 'UPDATE' then 'would restore' else 'would re-add' end;
        else
          begin
            if c.op = 'INSERT' then
              execute format('delete from %1$s t using jsonb_populate_record(null::%1$s, $1) r where %2$s', tbl, cond) using c.pk;
              res := 'deleted';
            else
              select string_agg(quote_ident(a.attname), ', ' order by a.attnum),
                     string_agg('r.' || quote_ident(a.attname), ', ' order by a.attnum)
                into cols, rcols
              from pg_attribute a
              where a.attrelid = tbl and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
                and (c.op = 'DELETE' or a.attidentity <> 'a');
              if c.op = 'UPDATE' then
                execute format('update %1$s t set (%2$s) = row(%3$s) from jsonb_populate_record(null::%1$s, $1) r where %4$s', tbl, cols, rcols, cond)
                  using c.old_row;
                res := 'restored';
              else
                execute format('insert into %1$s (%2$s) overriding system value select %3$s from jsonb_populate_record(null::%1$s, $1) r', tbl, cols, rcols)
                  using c.old_row;
                res := 're-added';
              end if;
            end if;
          exception
            when foreign_key_violation then
              res := null; -- try again after the others
            when others then
              res := 'error: ' || sqlerrm;
          end;
        end if;
      end if;
      if res is not null then
        waiting := array_remove(waiting, c.id);
        progress := true;
        if not dry_run then
          update public.agent_changes a set undone_at = now(), undo_result = res where a.id = c.id;
        end if;
        change_id := c.id; table_name := c.table_name; op := c.op; pk := c.pk; result := res;
        return next;
      end if;
    end loop;
    exit when not progress;
  end loop;
  for c in select a.* from public.agent_changes a where a.id = any (waiting) order by a.id desc loop
    change_id := c.id; table_name := c.table_name; op := c.op; pk := c.pk; result := 'error: blocked by a foreign key';
    return next;
  end loop;
end $$;

/**
 * Gives the agent account the Google identity getWorkUser() requires. Only for addresses on
 * the reserved .invalid domain, so it can't be used to vouch for a real person.
 */
create or replace function public.agent_add_google_identity(agent_id uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  u auth.users;
begin
  select * into u from auth.users where id = agent_id;
  if not found or u.email not like 'agent@%.invalid' then
    raise exception 'Only the agent account (agent@….invalid) can get a stand-in Google identity';
  end if;
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    'agent-' || agent_id::text, agent_id,
    jsonb_build_object('sub', 'agent-' || agent_id::text, 'email', u.email, 'email_verified', true, 'full_name', 'Agent'),
    'google', now(), now(), now()
  )
  on conflict do nothing;
end $$;

revoke all on function public.agent_request() from public, anon, authenticated;
revoke all on function public.agent_log_change() from public, anon, authenticated;
revoke all on function public.agent_track_tables() from public, anon, authenticated;
revoke all on function public.agent_undo(boolean) from public, anon, authenticated;
revoke all on function public.agent_add_google_identity(uuid) from public, anon, authenticated;
grant execute on function public.agent_track_tables() to service_role;
grant execute on function public.agent_undo(boolean) to service_role;
grant execute on function public.agent_add_google_identity(uuid) to service_role;
