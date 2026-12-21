import type { WorkData, WorkItem, WorkKind } from "./work";

/** One edit sent to the server. The revision is filled in at send time, from the newest row the browser has. */
export type WorkChange = {
  id?: string;
  kind?: WorkKind;
  title?: string;
  data?: WorkData;
  archived?: boolean;
  deleted?: boolean;
};

/** Rows the server returned from a save win over an older page snapshot; rows the snapshot hasn't seen yet go last. */
export function mergeItems(snapshot: WorkItem[], saved: Map<string, WorkItem>): WorkItem[] {
  if (!saved.size) return snapshot;
  const seen = new Set<string>();
  const merged = snapshot.map((i) => {
    seen.add(i.id);
    const s = saved.get(i.id);
    return s && s.revision > i.revision ? s : i;
  });
  for (const s of saved.values()) if (!seen.has(s.id)) merged.push(s);
  return merged;
}

/** Shows edits that are still on their way to the server. */
export function applyChanges(items: WorkItem[], changes: WorkChange[], now: string): WorkItem[] {
  const byId = new Map<string, WorkChange[]>();
  for (const c of changes) if (c.id) byId.set(c.id, [...(byId.get(c.id) ?? []), c]);
  if (!byId.size) return items;
  return items.map((i) => {
    let next = i;
    for (const c of byId.get(i.id) ?? [])
      next = {
        ...next,
        ...(c.title !== undefined ? { title: c.title } : {}),
        data: { ...next.data, ...c.data },
        ...(c.deleted !== undefined ? { deleted_at: c.deleted ? now : null } : {}),
        ...(c.archived !== undefined ? { archived: c.archived } : {}),
      };
    return next;
  });
}

/**
 * When a save is rejected because a teammate saved first, it can be re-sent on their revision
 * as long as they didn't touch the same fields (or trash/archive the item).
 */
export function canRebase(change: WorkChange, base: WorkItem | undefined, fresh: WorkItem): boolean {
  if (!base) return false;
  if (!!base.deleted_at !== !!fresh.deleted_at || base.archived !== fresh.archived) return false;
  if (change.title !== undefined && base.title !== fresh.title) return false;
  const before = base.data as Record<string, unknown>;
  const after = fresh.data as Record<string, unknown>;
  return Object.keys(change.data ?? {}).every((k) => JSON.stringify(before[k]) === JSON.stringify(after[k]));
}

/** Only the properties a form actually changed, so saving it can't undo a teammate's edit to the others. An empty field is the same as an unset one. */
export function changedData(next: WorkData, previous: WorkData): WorkData {
  const before = previous as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(next).filter(([k, v]) => JSON.stringify(v ?? "") !== JSON.stringify(before[k] ?? "")),
  ) as WorkData;
}

/** What an edit form changed on the item it was opened on, title included; null when nothing did. */
export function formEdits(item: WorkItem, title: string, data: WorkData): { title?: string; data?: WorkData } | null {
  const renamed = title.trim() !== item.title;
  const edits = changedData(data, item.data);
  const edited = Object.keys(edits).length > 0;
  if (!renamed && !edited) return null;
  return { ...(renamed ? { title } : {}), ...(edited ? { data: edits } : {}) };
}

/**
 * The rows a save produced, found in a fresh read, or null when it isn't there. `known` holds the ids
 * from before the save, so a new item is never mistaken for an older one with the same title.
 */
export function savedRows(changes: WorkChange[], known: Set<string>, items: WorkItem[]): WorkItem[] | null {
  const seen = new Set(known);
  const found: WorkItem[] = [];
  for (const c of changes) {
    const row = items.find((i) =>
      c.id ? i.id === c.id : !seen.has(i.id) && i.kind === c.kind && i.title === c.title?.trim(),
    );
    if (!row) return null;
    if (c.id) {
      if (c.title !== undefined && c.title.trim() !== row.title) return null;
      if (c.archived !== undefined && c.archived !== row.archived) return null;
      if (c.deleted !== undefined && c.deleted !== !!row.deleted_at) return null;
      if (Object.values(changedData(c.data ?? {}, row.data)).some((v) => v !== undefined)) return null;
    }
    seen.add(row.id);
    found.push(row);
  }
  return found;
}

export type SaveResult = { ok: true; items: WorkItem[] } | { ok: false; error: string };
/** What the server action answers; `current` carries the newer rows when a teammate saved first. */
export type SaveReply = SaveResult | { ok: false; error: string; current?: WorkItem[] };

/** A save with no answer after this long is given up on, so it can't hold up the ones behind it. */
export const SAVE_TIMEOUT_MS = 20_000;

/**
 * Sends saves to the server one at a time, each against the newest revision this browser has seen,
 * so edits made in quick succession never reject each other.
 *
 * A save that gets no answer (timed out, or the connection dropped) may still have reached the
 * server. It is never sent again, which could add a second copy; the workspace is re-read instead,
 * and the save counts as done if it's there.
 */
export function createSaveQueue(options: {
  send: (changes: (WorkChange & { revision?: number })[], signal: AbortSignal) => Promise<SaveReply>;
  /** The row as the latest page snapshot has it. */
  snapshot: (id: string) => WorkItem | undefined;
  /** Every row the server has handed back so far, after each reply. */
  onRows: (rows: Map<string, WorkItem>) => void;
  /** The ids of every row in the latest page snapshot. */
  ids?: () => string[];
  /** Re-reads the workspace; null when that fails. */
  read?: () => Promise<WorkItem[] | null>;
  timeoutMs?: number;
}) {
  const rows = new Map<string, WorkItem>();
  let last: Promise<unknown> = Promise.resolve();
  const newest = (id: string) => {
    const mine = rows.get(id);
    const theirs = options.snapshot(id);
    return mine && (!theirs || mine.revision >= theirs.revision) ? mine : theirs;
  };
  const accept = (incoming: WorkItem[]) => {
    for (const row of incoming) {
      const have = rows.get(row.id);
      if (!have || row.revision >= have.revision) rows.set(row.id, row);
    }
    options.onRows(rows);
  };
  const send = async (changes: WorkChange[]): Promise<SaveReply> => {
    const known = new Set([...(options.ids?.() ?? []), ...rows.keys()]);
    try {
      return await options.send(
        changes.map((c) => (c.id ? { ...c, revision: newest(c.id)?.revision } : c)),
        AbortSignal.timeout(options.timeoutMs ?? SAVE_TIMEOUT_MS),
      );
    } catch {
      const now = await options.read?.();
      const saved = now && savedRows(changes, known, now);
      if (saved) return { ok: true, items: saved };
      // Later edits to the same items go on top of what's really there.
      if (now) accept(now.filter((i) => changes.some((c) => c.id === i.id)));
      return {
        ok: false,
        error: changes.every((c) => c.id)
          ? "Couldn't reach the server, so this may not have saved. Check your connection and try again."
          : "Couldn't reach the server. Check whether this was added before trying again.",
      };
    }
  };
  async function run(changes: WorkChange[]): Promise<SaveResult> {
    const before = changes.map((c) => (c.id ? newest(c.id) : undefined));
    let reply = await send(changes);
    if (!reply.ok && "current" in reply && reply.current?.length) {
      // A teammate saved first. Take their rows, and re-send when they changed other fields than ours.
      const fresh = reply.current;
      accept(fresh);
      const clear = changes.every((c, n) => {
        const row = fresh.find((r) => r.id === c.id);
        return !row || canRebase(c, before[n], row);
      });
      if (clear) reply = await send(changes);
    }
    if (reply.ok) accept(reply.items);
    return reply.ok ? reply : { ok: false, error: reply.error };
  }
  return (changes: WorkChange[]) => {
    const result = last.then(() => run(changes));
    last = result;
    return result;
  };
}
