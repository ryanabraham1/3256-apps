-- A command is marked running when it is handed to the Auto-Scout computer. If that reply is lost
-- or the computer stops, nothing ever finishes it, and 20 of those blocked every later command at
-- every event. Stop counting a command that has been running for over an hour.
-- Unchanged from 20261107120000 except the count.
create or replace function autoscout_send_command(
  p_event_key text,
  p_kind text,
  p_payload jsonb default '{}'
) returns autoscout_command
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_command autoscout_command;
begin
  if octet_length(coalesce(p_payload, '{}')::text) > 32768 then
    raise exception 'that command is too large' using errcode = '22023';
  end if;
  if (
    select count(*) from autoscout_command
    where status = 'queued' or (status = 'running' and updated_at > now() - interval '1 hour')
  ) >= 20 then
    raise exception 'the Auto-Scout computer has too many commands waiting' using errcode = '53400';
  end if;
  insert into autoscout_command (event_key, kind, payload)
  values (p_event_key, p_kind, coalesce(p_payload, '{}'))
  returning * into v_command;
  return v_command;
end;
$$;

revoke all on function autoscout_send_command(text, text, jsonb) from public;
grant execute on function autoscout_send_command(text, text, jsonb) to anon, authenticated;
