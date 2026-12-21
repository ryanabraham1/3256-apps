-- upsert_match_report rejected good reports, or credited them to the wrong scout.
-- Unchanged from 20260710192440 except:
--
-- 1. The team only has to be on the reported alliance, not still at the reported
--    station. A reordered lineup used to raise 23503 for a report that was right
--    when captured, and the phone treats 23503 as final. The report is stored at
--    the team's current station. A team on the other alliance, or not in the
--    match, is still rejected.
-- 2. A report that names its scout is never credited to whoever is signed in on
--    the phone, which also replaced that person's own report for the match. When
--    the named scout's row is gone, they get a new one.
--
-- Scoring is untouched: station and scout are not scoring inputs.
create or replace function public.upsert_match_report(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_input_scout_id uuid;
  v_resolved_scout uuid;
  v_event_key text;
  v_match_key text;
  v_scout_name text;
  v_schema int;
  v_incoming_rev bigint;
  v_existing public.match_scouting_report%rowtype;
  v_slot_existing public.match_scouting_report%rowtype;
  v_candidate public.match_scouting_report%rowtype;
  v_existing_canonical jsonb;
  v_candidate_canonical jsonb;
  v_id_lock bigint;
  v_slot_lock bigint;
  v_rating int;
  v_team int;
  v_station int;
  v_lineup int[];
begin
  perform public.validate_match_report_payload(p);

  v_id := (p->>'id')::uuid;
  v_input_scout_id := (p->>'scout_id')::uuid;
  v_event_key := p->>'event_key';
  v_match_key := p->>'match_key';
  v_scout_name := nullif(btrim(p->>'scout_name'), '');
  v_schema := (p->>'schema_version')::int;
  v_team := (p->>'target_team_number')::int;
  v_station := (p->>'station')::int;
  v_incoming_rev := coalesce((p->>'row_revision')::bigint, 1);
  perform pg_advisory_xact_lock_shared(
    hashtextextended('event_write:' || v_event_key, 0)
  );

  select case p->>'alliance_color'
    when 'red' then array[m.red1, m.red2, m.red3]
    when 'blue' then array[m.blue1, m.blue2, m.blue3]
  end
  into v_lineup
  from public.match m
  where m.match_key = v_match_key and m.event_key = v_event_key;

  if not found then
    raise exception 'match does not belong to event' using errcode = '23503';
  end if;
  -- Stations can be reordered after the capture (playoff lineups, roster fixes).
  -- The scout watched the robot, so follow it within its alliance.
  if v_lineup[v_station] is distinct from v_team then
    v_station := array_position(v_lineup, v_team);
  end if;
  if v_station is null
     or not exists (
       select 1 from public.event_team et
       where et.event_key = v_event_key
         and et.team_number = v_team
     )
  then
    raise exception 'target team does not occupy the reported station'
      using errcode = '23503';
  end if;

  -- Serialize provisioning/re-resolution of the caller-supplied identity.
  perform pg_advisory_xact_lock(
    hashtextextended('match_report_input_scout:' || v_input_scout_id::text, 0)
  );

  select s.id into v_resolved_scout
  from public.scout s
  where s.id = v_input_scout_id and s.event_key = v_event_key;

  if v_resolved_scout is null and v_scout_name is not null then
    perform pg_advisory_xact_lock(
      hashtextextended(
        'scout_name:' || v_event_key || ':' || lower(btrim(v_scout_name)),
        0
      )
    );
    select s.id into v_resolved_scout
    from public.scout s
    where s.event_key = v_event_key
      and lower(btrim(s.display_name)) = lower(btrim(v_scout_name))
    order by s.created_at nulls last, s.id
    limit 1;
  end if;

  -- A report that already landed keeps its scout, so a retry or edit of one that
  -- was credited to the caller before this migration still goes through.
  if v_resolved_scout is null and v_scout_name is not null then
    select r.scout_id into v_resolved_scout
    from public.match_scouting_report r
    where r.id = v_id and r.event_key = v_event_key;
  end if;

  -- Only a report without a name may fall back to the caller: a phone can still
  -- hold reports from someone who used it before.
  if v_resolved_scout is null and v_scout_name is null
     and auth.uid() is not null
  then
    select s.id into v_resolved_scout
    from public.scout s
    where s.event_key = v_event_key and s.auth_uid = auth.uid()
    limit 1;
  end if;

  if v_resolved_scout is null then
    insert into public.scout (id, event_key, display_name, auth_uid)
    values (
      -- The id may belong to another event's scout, and the caller may already
      -- be someone else here; use fresh ids then.
      case when exists (
        select 1 from public.scout s where s.id = v_input_scout_id
      ) then gen_random_uuid() else v_input_scout_id end,
      v_event_key,
      coalesce(v_scout_name, case
        when auth.uid() is null then 'Imported scout' else 'Scout' end),
      case when auth.uid() is null or exists (
        select 1 from public.scout s
        where s.event_key = v_event_key and s.auth_uid = auth.uid()
      ) then gen_random_uuid() else auth.uid() end
    )
    on conflict do nothing
    returning id into v_resolved_scout;
  end if;
  if v_resolved_scout is null then
    raise exception 'scout identity could not be resolved in event'
      using errcode = '23503';
  end if;

  -- Acquire both namespace locks in numeric order to avoid lock-order cycles.
  v_id_lock := hashtextextended('match_report_id:' || v_id::text, 0);
  v_slot_lock := hashtextextended(
    'match_report_slot:' || v_match_key || ':' || v_resolved_scout::text,
    0
  );
  perform pg_advisory_xact_lock(least(v_id_lock, v_slot_lock));
  if v_id_lock <> v_slot_lock then
    perform pg_advisory_xact_lock(greatest(v_id_lock, v_slot_lock));
  end if;

  select * into v_existing
  from public.match_scouting_report r
  where r.id = v_id
  for update;

  select * into v_slot_existing
  from public.match_scouting_report r
  where r.match_key = v_match_key
    and r.scout_id = v_resolved_scout
    and not r.deleted
  for update;

  v_candidate.id := v_id;
  v_candidate.schema_version := v_schema;
  v_candidate.app_version := p->>'app_version';
  v_candidate.device_id := p->>'device_id';
  v_candidate.row_revision := v_incoming_rev;
  v_candidate.deleted := coalesce((p->>'deleted')::boolean, false);
  v_candidate.event_key := v_event_key;
  v_candidate.match_key := v_match_key;
  v_candidate.scout_id := v_resolved_scout;
  v_candidate.target_team_number := v_team;
  v_candidate.alliance_color := p->>'alliance_color';
  v_candidate.station := v_station;
  v_candidate.inactive_first := (p->>'inactive_first')::boolean;
  v_candidate.inactive_first_source := nullif(p->>'inactive_first_source', '');
  v_candidate.teleop_clock_unconfirmed :=
    coalesce((p->>'teleop_clock_unconfirmed')::boolean, false);
  v_candidate.fuel_bursts := coalesce(p->'fuel_bursts', '[]'::jsonb);
  v_candidate.feeding_bursts := coalesce(p->'feeding_bursts', '[]'::jsonb);
  v_candidate.climb_level := coalesce((p->>'climb_level')::int, 0);
  v_candidate.climb_attempted := coalesce((p->>'climb_attempted')::boolean, false);
  v_candidate.climb_success := coalesce((p->>'climb_success')::boolean, false);
  v_candidate.auto_start_position := p->'auto_start_position';
  v_candidate.auto_path := p->'auto_path';
  v_candidate.auto_left_starting_line :=
    coalesce((p->>'auto_left_starting_line')::boolean, false);
  v_candidate.auto_climb_level1 :=
    coalesce((p->>'auto_climb_level1')::boolean, false);
  select coalesce(array_agg(x.value), '{}'::text[])
  into v_candidate.intake_sources
  from jsonb_array_elements_text(coalesce(p->'intake_sources', '[]'::jsonb)) x;
  v_candidate.max_fuel_capacity_observed :=
    coalesce((p->>'max_fuel_capacity_observed')::int, 0);
  v_rating := coalesce((p->>'defense_rating')::int, 0);
  v_candidate.defense_rating :=
    public.normalized_qualitative_rating(v_schema, v_rating);
  v_rating := coalesce((p->>'driver_skill')::int, 0);
  v_candidate.driver_skill :=
    public.normalized_qualitative_rating(v_schema, v_rating);
  v_rating := coalesce((p->>'agility')::int, 0);
  v_candidate.agility :=
    public.normalized_qualitative_rating(v_schema, v_rating);
  v_candidate.pins := coalesce((p->>'pins')::int, 0);
  v_candidate.fouls_minor := coalesce((p->>'fouls_minor')::int, 0);
  v_candidate.fouls_major := coalesce((p->>'fouls_major')::int, 0);
  select coalesce(array_agg(x.value), '{}'::text[])
  into v_candidate.foul_reasons
  from jsonb_array_elements_text(coalesce(p->'foul_reasons', '[]'::jsonb)) x;
  v_candidate.no_show := coalesce((p->>'no_show')::boolean, false);
  v_candidate.died := coalesce((p->>'died')::boolean, false);
  v_candidate.tipped := coalesce((p->>'tipped')::boolean, false);
  v_candidate.dropped_fuel := coalesce((p->>'dropped_fuel')::boolean, false);
  v_candidate.fed_corral := coalesce((p->>'fed_corral')::boolean, false);
  v_candidate.notes := p->>'notes';
  v_candidate.defense_duration_ms :=
    coalesce((p->>'defense_duration_ms')::int, 0);
  v_candidate.defended_duration_ms :=
    coalesce((p->>'defended_duration_ms')::int, 0);
  v_candidate.defense_intervals := coalesce(p->'defense_intervals', '[]'::jsonb);
  v_candidate.defended_intervals := coalesce(p->'defended_intervals', '[]'::jsonb);

  v_candidate_canonical := to_jsonb(v_candidate) - array[
    'created_at', 'updated_at', 'server_received_at',
    'auto_fuel', 'teleop_fuel_active', 'teleop_fuel_inactive',
    'endgame_fuel', 'fuel_by_shift', 'fuel_points',
    'fuel_estimate_confidence'
  ]::text[];

  if v_existing.id is not null then
    if v_existing.event_key <> v_event_key
       or v_existing.match_key <> v_match_key
       or v_existing.scout_id <> v_resolved_scout
    then
      return jsonb_build_object(
        'status', 'conflict',
        'current_revision', v_existing.row_revision,
        'identity_conflict', true
      );
    end if;
    if v_incoming_rev < v_existing.row_revision then
      return jsonb_build_object(
        'status', 'stale',
        'current_revision', v_existing.row_revision
      );
    end if;

    v_existing_canonical := to_jsonb(v_existing) - array[
      'created_at', 'updated_at', 'server_received_at',
      'auto_fuel', 'teleop_fuel_active', 'teleop_fuel_inactive',
      'endgame_fuel', 'fuel_by_shift', 'fuel_points',
      'fuel_estimate_confidence'
    ]::text[];
    if v_incoming_rev = v_existing.row_revision then
      -- The station follows the lineup, so on its own it is not a new edit.
      if v_candidate_canonical - 'station' = v_existing_canonical - 'station' then
        return jsonb_build_object(
          'status', 'idempotent',
          'current_revision', v_existing.row_revision
        );
      end if;
      return jsonb_build_object(
        'status', 'conflict',
        'current_revision', v_existing.row_revision
      );
    end if;
  end if;

  perform set_config('app.skip_msr_bump', 'on', true);

  if not v_candidate.deleted
     and v_slot_existing.id is not null
     and v_slot_existing.id <> v_id
  then
    update public.match_scouting_report
    set deleted = true,
        row_revision = row_revision + 1
    where id = v_slot_existing.id;
  end if;

  if v_existing.id is null then
    insert into public.match_scouting_report (
      id, schema_version, app_version, device_id, event_key, match_key, scout_id,
      target_team_number, alliance_color, station, inactive_first,
      inactive_first_source, teleop_clock_unconfirmed, fuel_bursts,
      feeding_bursts, climb_level, climb_attempted, climb_success,
      auto_start_position, auto_path, auto_left_starting_line, auto_climb_level1,
      intake_sources, max_fuel_capacity_observed, defense_rating, driver_skill,
      agility, pins, fouls_minor, fouls_major, foul_reasons, no_show, died,
      tipped, dropped_fuel, fed_corral, notes, defense_duration_ms,
      defended_duration_ms, defense_intervals, defended_intervals,
      row_revision, deleted
    ) values (
      v_candidate.id, v_candidate.schema_version, v_candidate.app_version,
      v_candidate.device_id, v_candidate.event_key, v_candidate.match_key,
      v_candidate.scout_id, v_candidate.target_team_number,
      v_candidate.alliance_color, v_candidate.station,
      v_candidate.inactive_first, v_candidate.inactive_first_source,
      v_candidate.teleop_clock_unconfirmed, v_candidate.fuel_bursts,
      v_candidate.feeding_bursts, v_candidate.climb_level,
      v_candidate.climb_attempted, v_candidate.climb_success,
      v_candidate.auto_start_position, v_candidate.auto_path,
      v_candidate.auto_left_starting_line, v_candidate.auto_climb_level1,
      v_candidate.intake_sources, v_candidate.max_fuel_capacity_observed,
      v_candidate.defense_rating, v_candidate.driver_skill,
      v_candidate.agility, v_candidate.pins, v_candidate.fouls_minor,
      v_candidate.fouls_major, v_candidate.foul_reasons, v_candidate.no_show,
      v_candidate.died, v_candidate.tipped, v_candidate.dropped_fuel,
      v_candidate.fed_corral, v_candidate.notes,
      v_candidate.defense_duration_ms, v_candidate.defended_duration_ms,
      v_candidate.defense_intervals, v_candidate.defended_intervals,
      v_candidate.row_revision, v_candidate.deleted
    );
  else
    update public.match_scouting_report
    set schema_version = v_candidate.schema_version,
        app_version = v_candidate.app_version,
        device_id = v_candidate.device_id,
        target_team_number = v_candidate.target_team_number,
        alliance_color = v_candidate.alliance_color,
        station = v_candidate.station,
        inactive_first = v_candidate.inactive_first,
        inactive_first_source = v_candidate.inactive_first_source,
        teleop_clock_unconfirmed = v_candidate.teleop_clock_unconfirmed,
        fuel_bursts = v_candidate.fuel_bursts,
        feeding_bursts = v_candidate.feeding_bursts,
        climb_level = v_candidate.climb_level,
        climb_attempted = v_candidate.climb_attempted,
        climb_success = v_candidate.climb_success,
        auto_start_position = v_candidate.auto_start_position,
        auto_path = v_candidate.auto_path,
        auto_left_starting_line = v_candidate.auto_left_starting_line,
        auto_climb_level1 = v_candidate.auto_climb_level1,
        intake_sources = v_candidate.intake_sources,
        max_fuel_capacity_observed = v_candidate.max_fuel_capacity_observed,
        defense_rating = v_candidate.defense_rating,
        driver_skill = v_candidate.driver_skill,
        agility = v_candidate.agility,
        pins = v_candidate.pins,
        fouls_minor = v_candidate.fouls_minor,
        fouls_major = v_candidate.fouls_major,
        foul_reasons = v_candidate.foul_reasons,
        no_show = v_candidate.no_show,
        died = v_candidate.died,
        tipped = v_candidate.tipped,
        dropped_fuel = v_candidate.dropped_fuel,
        fed_corral = v_candidate.fed_corral,
        notes = v_candidate.notes,
        defense_duration_ms = v_candidate.defense_duration_ms,
        defended_duration_ms = v_candidate.defended_duration_ms,
        defense_intervals = v_candidate.defense_intervals,
        defended_intervals = v_candidate.defended_intervals,
        deleted = v_candidate.deleted,
        row_revision = v_candidate.row_revision
    where id = v_id;
  end if;

  perform public.recompute_match_report_aggregates(v_id);
  perform set_config('app.skip_msr_bump', 'off', true);

  return jsonb_build_object(
    'status', 'applied',
    'current_revision', v_incoming_rev,
    'superseded_id', case
      when v_slot_existing.id is not null and v_slot_existing.id <> v_id
      then v_slot_existing.id else null end
  );
end;
$$;

revoke all on function public.upsert_match_report(jsonb) from public;
grant execute on function public.upsert_match_report(jsonb)
  to anon, authenticated, service_role;
