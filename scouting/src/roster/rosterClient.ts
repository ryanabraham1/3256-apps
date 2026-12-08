// src/roster/rosterClient.ts
// Reads and manages the team-scoped `scouter_roster` table. The roster persists
// across events (no event_key). Names are added only by a 3256 Tools sign-in
// (complete_tools_sign_in); leads can hide or delete them in the Scouters panel.
//
// A roster entry can be HIDDEN (migration 0020): hidden scouters keep all of
// their reports but disappear from the "Who are you?" picker and from new
// assignment seeding. `listRoster` excludes them by default so the picker / the
// offline preload never show a hidden name; the admin panel passes
// `{ includeHidden: true }` to manage them.
import { supabase } from '@/lib/supabase';

export interface RosterScouter {
  id: string;
  name: string;
  hidden: boolean;
}

interface RosterRow {
  id: string;
  name: string;
  hidden: boolean | null;
}

/**
 * Roster names, alphabetical (case-insensitive). Hidden scouters are excluded
 * unless `includeHidden` is set (the dashboard Scouters panel manages them).
 */
export async function listRoster(opts?: { includeHidden?: boolean }): Promise<RosterScouter[]> {
  let query = supabase.from('scouter_roster').select('id,name,hidden');
  if (!opts?.includeHidden) {
    query = query.eq('hidden', false);
  }
  const { data, error } = await query.order('name', { ascending: true });
  if (error) {
    throw new Error(error.message);
  }
  return ((data ?? []) as RosterRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    hidden: r.hidden ?? false,
  }));
}

/** Remove a roster entry by id (leaves any `scout` rows/reports — use
 *  deleteRosterScouter for a full team-wide delete). */
export async function removeScouter(id: string): Promise<void> {
  const { error } = await supabase.from('scouter_roster').delete().eq('id', id);
  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Hide or unhide a scouter by name. Hidden scouters keep all their reports but
 * are removed from assignment seeding. Only changes names already on the roster.
 */
export async function setScouterHidden(name: string, hidden: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_roster_hidden', {
    p_name: name,
    p_hidden: hidden,
  });
  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Permanently delete a scouter team-wide by name: the roster entry AND every
 * `scout` row with that name across all events, plus their reports/assignments.
 */
export async function deleteRosterScouter(name: string): Promise<void> {
  const { error } = await supabase.rpc('delete_roster_scouter', { p_name: name });
  if (error) {
    throw new Error(error.message);
  }
}
