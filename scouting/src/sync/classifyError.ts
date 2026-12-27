// src/sync/classifyError.ts
//
// Sync error taxonomy — see phase3-contracts.md §9.
//
// transient (→ markDirtyRetry, backoff, retry):
//   network failure ("Failed to fetch", TypeError), offline, HTTP 5xx / 408 / 429,
//   no/empty response.
// terminal (→ markSyncError dead-letter):
//   PostgREST validation (4xx other than 408/429), auth/ownership (42501, 401, 403),
//   malformed payload.
//
// Unknown / ambiguous → 'transient': preserve local data rather than
// dead-lettering without a definitive server verdict.

import { isSignInRequired } from '@/lib/signInRefusal';

export type SyncErrorKind = 'transient' | 'terminal';

/** HTTP status codes that are retryable even though they are 4xx. */
const TRANSIENT_4XX = new Set([408, 429]);

/**
 * Postgres SQLSTATE classes that are transient infrastructure failures (retry),
 * not permanent validation/auth errors. Connection (08), insufficient resources
 * (53, e.g. 53300 too_many_connections), operator intervention (57P), and
 * serialization/deadlock (40001 / 40P01).
 */
const TRANSIENT_SQLSTATE = /^(08|53|57P|57014|55P03|40001|40P01)/i;

/**
 * PostgREST itself could not reach or read the database (restart, schema-cache
 * reload, connection-pool timeout). supabase-js puts the 503/504 on the response,
 * not on the error the outboxes see, so the code is all there is to go on.
 */
const POSTGREST_DB_DOWN = /^PGRST00[0-3]$/;

function isTransientDbCode(code: string): boolean {
  return TRANSIENT_SQLSTATE.test(code) || POSTGREST_DB_DOWN.test(code);
}

/** Extract a numeric HTTP-ish status from a `.status` or `.code` field. */
function numericStatus(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

function classifyHttpStatus(status: number): SyncErrorKind {
  // 5xx server errors are retryable.
  if (status >= 500) return 'transient';
  // Specific retryable 4xx (timeout / rate-limit).
  if (TRANSIENT_4XX.has(status)) return 'transient';
  // Any other 4xx is a validation/auth failure → dead-letter.
  if (status >= 400) return 'terminal';
  // Anything below 400 is not an error shape we recognize → retry.
  return 'transient';
}

export function classifySyncError(err: unknown): SyncErrorKind {
  // No/empty response → treat as a transient network gap.
  if (err == null) return 'transient';

  // Not signed in with 3256 Tools: the report is fine and sends after signing in.
  if (isSignInRequired(err)) return 'transient';

  // Network failures throw a TypeError (fetch) — always retryable.
  if (err instanceof TypeError) return 'transient';

  if (typeof err === 'object') {
    const e = err as { status?: unknown; code?: unknown; message?: unknown };

    // 1. Prefer an explicit numeric HTTP status.
    const status = numericStatus(e.status);
    if (status !== null) return classifyHttpStatus(status);

    // 2. A `.code` may be a numeric-string HTTP status (e.g. "503") OR a
    //    PostgREST/Postgres error code (e.g. "42501", "PGRST204"). Only treat
    //    it as an HTTP status when it falls in the valid HTTP range; Postgres
    //    SQLSTATE codes like "42501" are 5 digits and must NOT be read as 5xx.
    //    An empty-string code (fetch-failure shape) is "no code".
    if (e.code != null && e.code !== '') {
      const codeStatus = numericStatus(e.code);
      if (codeStatus !== null && codeStatus >= 100 && codeStatus <= 599) {
        return classifyHttpStatus(codeStatus);
      }
      // Postgres connection / resource / serialization-class SQLSTATEs are
      // transient infrastructure hiccups, not validation failures — retry them
      // instead of dead-lettering:
      //   08xxx  connection exception
      //   53xxx  insufficient resources (e.g. 53300 too_many_connections)
      //   57Pxx  operator intervention (admin_shutdown / cannot_connect_now)
      //   40001  serialization_failure   40P01  deadlock_detected
      //   PGRST000-003  PostgREST cannot reach the database
      if (typeof e.code === 'string' && isTransientDbCode(e.code)) {
        return 'transient';
      }
      // Any other code = a DB/PostgREST/Postgres error code → terminal
      // (validation / auth / ownership).
      return 'terminal';
    }

    // 3. Fall back to message sniffing for network failures. supabase-js does
    //    NOT throw on transport failure — it resolves with
    //    `error: { message: "TypeError: Failed to fetch", …, code: "" }` (the
    //    empty code is treated as absent above so this branch is reachable).
    if (typeof e.message === 'string' && isNetworkMessage(e.message)) {
      return 'transient';
    }
  }

  // Unknown / ambiguous → transient (retry rather than dead-letter prematurely).
  return 'transient';
}

function isNetworkMessage(message: string): boolean {
  // "AbortError: …" / "TimeoutError: …" is the client-side request timeout
  // (`db.timeout` in lib/supabase.ts) firing on a stalled link — a transport
  // gap with no server verdict, same as a thrown fetch TypeError.
  // `\b` keeps Safari's "Load failed" from matching our own "Photo upload failed".
  return /failed to fetch|network|\bload failed|fetch|abort|timed? ?out/i.test(message);
}

/**
 * True when the failure is a pure transport/network gap — no server verdict at
 * all: a thrown fetch TypeError, or the supabase-js resolved fetch-failure shape
 * (no status on the error, empty-string code, "Failed to fetch"-class message).
 * A dead venue network is this app's normal operating condition, so these do NOT
 * count toward SYNC_MAX_ATTEMPTS — they say nothing about the report itself. A
 * "sign in with 3256 Tools" refusal is treated the same way: it is about the device.
 */
export function isNetworkFailure(err: unknown): boolean {
  if (err instanceof TypeError || isSignInRequired(err)) return true;
  if (err == null || typeof err !== 'object') return false;
  const e = err as { status?: unknown; code?: unknown; message?: unknown };
  if (numericStatus(e.status) !== null) return false;
  if (e.code != null && e.code !== '') return false;
  return typeof e.message === 'string' && isNetworkMessage(e.message);
}

/**
 * Whether a transient failure is a SHARED outage — the server or the link is
 * the problem, so every other queued row would fail the same way right now —
 * as opposed to a per-row transient (an unknown error shape, a local race). Only
 * shared outages may open the cross-outbox sync circuit and stop a drain early;
 * a per-row transient just backs off that row and lets the rest of the queue
 * (and the other outboxes) proceed. Before this split one pit photo that kept
 * failing with an unclassifiable error paused EVERY upload on the device for up
 * to five minutes at a time.
 */
export function isSharedOutage(err: unknown): boolean {
  if (isNetworkFailure(err)) return true;
  if (err == null || typeof err !== 'object') return false;
  const e = err as { status?: unknown; code?: unknown };
  const status = numericStatus(e.status) ?? numericStatus(e.code);
  if (status !== null && status >= 100 && status <= 599) {
    return status >= 500 || TRANSIENT_4XX.has(status);
  }
  return typeof e.code === 'string' && isTransientDbCode(e.code);
}

/**
 * Validator failures whose underlying fields are fully covered by
 * sanitizeMatchReport. Identity, seat/FK, schema-version, and revision-conflict
 * failures are intentionally excluded: guessing those could attach a report to
 * the wrong match or overwrite newer scouting data.
 */
const AUTO_REPAIRABLE_REPORT_VALIDATION = new RegExp(
  [
    'fuel_bursts must be an array',
    'fuel burst (?:is malformed|value is outside its range)',
    'feeding_bursts must be an array',
    'feeding burst (?:is malformed|value is outside its range)',
    'auto_start_position is malformed',
    'auto_path is malformed',
    'intake_sources is malformed',
    'foul_reasons is malformed',
    '(?:defense_intervals|defended_intervals) (?:must be an array|contains a malformed interval|interval is outside its range)',
    'integer-valued match report field is fractional',
    'bounded match report field is outside its range',
    'inactive_first must be a JSON boolean or null',
    'inactive_first_source is invalid',
    'row_revision is outside the supported integer range',
    '(?:row_revision|climb_level|max_fuel_capacity_observed|defense_rating|driver_skill|agility|pins|fouls_minor|fouls_major|defense_duration_ms|defended_duration_ms) must be a JSON number',
    '(?:deleted|teleop_clock_unconfirmed|climb_attempted|climb_success|auto_left_starting_line|auto_climb_level1|no_show|died|tipped|dropped_fuel|fed_corral) must be a JSON boolean',
  ].join('|'),
  'i',
);

export function isAutoRepairableReportValidationError(
  message: string | null | undefined,
): boolean {
  return Boolean(message && AUTO_REPAIRABLE_REPORT_VALIDATION.test(message));
}
