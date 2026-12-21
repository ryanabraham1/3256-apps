export function minutesSince(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

/** "4m", "1h 12m", "2d 3h" */
export function durationShort(min: number): string {
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d}d ${hh}h` : `${d}d`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const min = minutesSince(iso, now);
  if (min < 1) return "just now";
  return `${durationShort(min)} ago`;
}

export function daysSince(iso: string, now = Date.now()): number {
  return Math.floor((now - new Date(iso).getTime()) / 86_400_000);
}

/** The team's timezone. The server runs in UTC, so times are shown and read in this one by name. */
const TEAM_ZONE = "America/Los_Angeles";

/** The Pacific wall-clock time of an instant, as a `datetime-local` value ("2026-12-21T15:30"). */
export function toPacific(at: Date | number): string {
  return pacificClock(at).slice(0, 16);
}
// Swedish dates are written YYYY-MM-DD HH:mm:ss.
const pacificClock = (at: Date | number) => new Date(at).toLocaleString("sv-SE", { timeZone: TEAM_ZONE }).replace(" ", "T");

/** The instant of a Pacific wall-clock time ("2026-12-21T15:30", or a day for its midnight); null when it isn't one. */
export function fromPacific(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2})?)?$/.exec(local);
  const wall = m ? Date.parse(`${m[1]}${m[2] ?? "T00:00"}Z`) : NaN;
  if (Number.isNaN(wall)) return null;
  // Twice, because the first offset is the one from hours earlier: wrong around a clock change.
  let at = wall;
  for (let i = 0; i < 2; i++) at = wall - (Date.parse(`${pacificClock(at)}Z`) - at);
  return new Date(at).toISOString();
}

/** The instants a from/to day filter covers, `end` not included. A day that can't be read isn't filtered on. */
export function pacificDays(from?: string, to?: string): { start: string | null; end: string | null } {
  const last = to ? Date.parse(`${to}T12:00Z`) : NaN;
  return {
    start: from ? fromPacific(from) : null,
    end: Number.isNaN(last) ? null : fromPacific(new Date(last + 86_400_000).toISOString().slice(0, 10)),
  };
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  // Noon UTC is the same calendar date in Los Angeles, so a date on its own doesn't shift.
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  return d.toLocaleDateString("en-US", { timeZone: TEAM_ZONE, month: "short", day: "numeric", year: "numeric" });
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    timeZone: TEAM_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function fmtNum(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

export function ageLabel(purchase: string | null): string {
  if (!purchase) return "—";
  const d = daysSince(purchase);
  if (d < 60) return `${d}d`;
  const mo = Math.floor(d / 30.4);
  if (mo < 24) return `${mo}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join("\n");
}
