import type { AttendanceStatus } from "@/lib/types";

/**
 * How many entries have each status, and the share attended. Late counts as attended, excused
 * meetings don't count either way, and with nothing to rate `rate` is null.
 */
export function tally(entries: ReadonlyArray<{ status: AttendanceStatus }>) {
  const counts = { present: 0, late: 0, excused: 0, absent: 0 };
  for (const entry of entries) counts[entry.status] += 1;
  const attended = counts.present + counts.late;
  const rated = attended + counts.absent;
  return { ...counts, recorded: entries.length, rate: rated ? attended / rated : null };
}

export function percent(rate: number | null, whenUnrated: number) {
  return rate === null ? whenUnrated : Math.round(rate * 100);
}

/** Rows by key, so a report reads the attendance once instead of once per member. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}
