/**
 * Which database "changed" pings a page re-reads for. Each re-read pulls the whole page from
 * Supabase (billed egress), so a page only refreshes for tables it shows. Pages not listed here
 * (home, admin, logs) refresh for everything except Work, which only the home page shows.
 */
const SECTIONS: [prefix: string, shows: (table: string) => boolean][] = [
  ["/battery", (t) => t === "batteries" || t === "battery_events" || t === "settings"],
  ["/stock", (t) => t.startsWith("fab_")],
  ["/tracker", (t) => t.startsWith("fab_")],
  ["/pit", (t) => t.startsWith("pit_")],
];

export function pageShowsTable(path: string, table: string | undefined): boolean {
  if (!table) return true;
  const section = SECTIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  if (section) return section[1](table);
  if (table.startsWith("work_")) return path === "/" || path.startsWith("/work-preview");
  return true;
}

/**
 * How long the browser keeps a page it has already loaded, so switching back to it shows it at
 * once instead of asking the server again (`staleTimes` in next.config.ts).
 */
export const KEEP_PAGES_SECONDS = 180;

// For the pages this tab has kept: when each was read, and when each table last changed.
const reads = new Map<string, number>();
const changes = new Map<string | undefined, number>();

/** A "changed" ping (or this tab's own save) touched a table; kept pages showing it are now out of date. */
export function noteChange(table: string | undefined, at = Date.now()) {
  changes.set(table, at);
}

/** The server just re-rendered `path`, which also drops every other page the browser had kept. */
export function pageReread(path: string, at = Date.now()) {
  reads.clear();
  reads.set(path, at);
}

/**
 * Moving to `path`: true when the copy the browser kept may be out of date and needs a re-read.
 * A page it hasn't kept (or kept too long ago) is read fresh by the navigation itself.
 */
export function arriveAt(path: string, at = Date.now()): boolean {
  const read = reads.get(path);
  if (read === undefined || at - read >= KEEP_PAGES_SECONDS * 1000) {
    reads.set(path, at);
    return false;
  }
  // People & access isn't covered by pings.
  if (path === "/admin") return true;
  return [...changes].some(([table, changed]) => changed >= read && pageShowsTable(path, table));
}
