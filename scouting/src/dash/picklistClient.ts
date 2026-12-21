// src/dash/picklistClient.ts
// Reads/writes the shared, staff-RLS'd picklist (phase4-contracts.md §6). One
// row per event in the `picklist` table (migration 0007). RLS (is_staff())
// scopes access on the server — this client carries no extra auth.
import { queryClient } from '@/lib/queryPersist';
import { supabase } from '@/lib/supabase';
import { mergePicklists, samePicklist } from '@/dash/picklistMerge';

/** Which of the two ordered picklists an entry belongs to. */
export type PicklistId = 'first' | 'second';

/** One ordered entry in an event's picklist (contracts §6). */
export interface PicklistEntry {
  teamNumber: number;
  tier?: string | null;
  note?: string | null;
  /** Coaching flag: "do not pick" / avoid. Additive JSONB — no migration. */
  dnp?: boolean;
  /**
   * Which picklist the team is on: `'second'` → the 2nd-pick list, anything
   * else (`'first'`/legacy null) → the 1st-pick list. Additive JSONB — rows
   * written by older builds (a per-row tier TAG, same values) read as list
   * membership with no migration. Order within `entries` is the order within
   * each list (the lists are filtered views of the one stored array).
   */
  tierType?: PicklistId | null;
}

/** A picklist as the server holds it. `updatedAt` is its version; null means no row yet. */
export interface PicklistSnapshot {
  entries: PicklistEntry[];
  updatedAt: string | null;
}

const PICKLIST_CACHE_PREFIX = 'picklist-cache:v1:';
const PICKLIST_DRAFT_PREFIX = 'picklist-draft:v1:';

function picklistCacheKey(eventKey: string): string {
  return `${PICKLIST_CACHE_PREFIX}${eventKey}`;
}

/** Last known-good event-scoped snapshot for read-only failed-load fallback. */
export function getCachedPicklist(eventKey: string): PicklistEntry[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(picklistCacheKey(eventKey)) ?? 'null');
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter(
        (entry): entry is PicklistEntry =>
          !!entry &&
          typeof entry === 'object' &&
          Number.isInteger((entry as PicklistEntry).teamNumber) &&
          (entry as PicklistEntry).teamNumber > 0,
      )
      .map((entry) => ({
        ...entry,
        dnp: entry.dnp ?? false,
        tierType: entry.tierType ?? null,
      }));
  } catch {
    return null;
  }
}

/** Cache only snapshots confirmed by a successful server read/write. */
export function cachePicklist(eventKey: string, entries: PicklistEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(picklistCacheKey(eventKey), JSON.stringify(entries));
  } catch {
    /* storage unavailable — remote persistence remains authoritative */
  }
}

/**
 * Keep edits the server doesn't have yet on this device, with the list they were
 * made against, so leaving the tab on dead wifi can't lose them. Returns the
 * stored text, which `clearPicklistDraft` needs.
 */
export function storePicklistDraft(
  eventKey: string,
  base: PicklistEntry[],
  entries: PicklistEntry[],
): string {
  const text = JSON.stringify({ base, entries });
  try {
    window.localStorage.setItem(`${PICKLIST_DRAFT_PREFIX}${eventKey}`, text);
  } catch {
    /* storage unavailable — the open screen still holds the edits */
  }
  return text;
}

/** Drop a draft once it is saved, unless a newer one has replaced it. */
export function clearPicklistDraft(eventKey: string, text: string): void {
  try {
    const key = `${PICKLIST_DRAFT_PREFIX}${eventKey}`;
    if (window.localStorage.getItem(key) === text) window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** This device's unsaved edits, if any, applied on top of the server's list. */
export function withPicklistDraft(
  eventKey: string,
  server: PicklistEntry[],
): { entries: PicklistEntry[]; draft: string | null } {
  try {
    const draft = window.localStorage.getItem(`${PICKLIST_DRAFT_PREFIX}${eventKey}`);
    if (!draft) return { entries: server, draft: null };
    const { base, entries } = JSON.parse(draft) as Record<'base' | 'entries', PicklistEntry[]>;
    return { entries: mergePicklists(base, entries, server), draft };
  } catch {
    return { entries: server, draft: null };
  }
}

/** Resolve an entry's list membership (legacy null/absent → the 1st-pick list). */
export function entryList(e: PicklistEntry): PicklistId {
  return e.tierType === 'second' ? 'second' : 'first';
}

/** The server's picklist and its version. A fresh event has no row: `[]` and null. */
export async function loadPicklist(eventKey: string): Promise<PicklistSnapshot> {
  const { data, error } = await supabase
    .from('picklist')
    .select('entries,updated_at')
    .eq('event_key', eventKey)
    .maybeSingle();

  if (error) {
    throw error;
  }

  // Normalize on read so callers always see booleans/null — legacy rows written
  // by older builds lack `dnp`/`tierType` (defensive forward/backward compat).
  const entries = (data?.entries as PicklistEntry[] | undefined) ?? [];
  const normalized = entries.map((e) => ({
    ...e,
    dnp: e.dnp ?? false,
    tierType: e.tierType ?? null,
  }));
  cachePicklist(eventKey, normalized);
  return { entries: normalized, updatedAt: (data?.updated_at as string | undefined) ?? null };
}

/**
 * The ordered picklist entries for an event, including edits on this device that
 * are still waiting to save. Returns `[]` when no row exists yet (a fresh event
 * has no picklist) — never throws on an empty picklist.
 */
export async function getPicklist(eventKey: string): Promise<PicklistEntry[]> {
  const { entries } = await loadPicklist(eventKey);
  return withPicklistDraft(eventKey, entries).entries;
}

const MAX_SAVE_TRIES = 5;

/** Now, but always later than `version`, so no two saves share a version. */
function nextVersion(version: string | null): string {
  const previous = version ? Date.parse(version) : 0;
  return new Date(Math.max(Date.now(), previous + 1)).toISOString();
}

/**
 * Save the whole ordered picklist, but only over the version it was edited from
 * (`base`). If a teammate saved in between, their changes are merged in and the
 * save is tried again. Returns what the server now holds, which is what the next
 * save must be based on.
 */
export async function savePicklist(
  eventKey: string,
  entries: PicklistEntry[],
  base: PicklistSnapshot,
): Promise<PicklistSnapshot> {
  let mine = entries;
  let from = base;
  for (let attempt = 0; attempt < MAX_SAVE_TRIES; attempt += 1) {
    const row = { entries: mine, updated_at: nextVersion(from.updatedAt) };
    // No rows back means the version moved on (or someone created the row first).
    const { data, error } =
      from.updatedAt === null
        ? await supabase
            .from('picklist')
            .upsert(
              { event_key: eventKey, ...row },
              { onConflict: 'event_key', ignoreDuplicates: true },
            )
            .select('updated_at')
        : await supabase
            .from('picklist')
            .update(row)
            .eq('event_key', eventKey)
            .eq('updated_at', from.updatedAt)
            .select('updated_at');

    if (error) {
      throw error;
    }
    const saved = data?.[0] as { updated_at: string } | undefined;
    if (saved) {
      cachePicklist(eventKey, mine);
      queryClient.setQueryData(['picklist', eventKey], mine);
      return { entries: mine, updatedAt: saved.updated_at };
    }

    const theirs = await loadPicklist(eventKey);
    // No row at all means nobody else's edits to merge with, not an emptied list.
    if (theirs.updatedAt !== null) mine = mergePicklists(from.entries, mine, theirs.entries);
    from = theirs;
    if (theirs.updatedAt !== null && samePicklist(mine, theirs.entries)) return theirs;
  }
  throw new Error('The picklist keeps changing on another device. Try again.');
}
