/**
 * Picking rows to act on together (the tracker's and the BOM's checkboxes).
 * A plain click flips one row. A shift-click sets every row between the last
 * row clicked and this one, in the order they're shown, to what the clicked
 * row becomes, like picking files in a file browser.
 */
export function pickRows(picked: ReadonlySet<string>, order: readonly string[], anchor: string | null, id: string, shift: boolean): Set<string> {
  const next = new Set(picked);
  const on = !picked.has(id);
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(id);
  if (!shift || from < 0 || to < 0) {
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }
  const [a, b] = from < to ? [from, to] : [to, from];
  for (const x of order.slice(a, b + 1)) {
    if (on) next.add(x);
    else next.delete(x);
  }
  return next;
}

/** Pick (or unpick) every row shown, keeping what's picked elsewhere. */
export function pickAll(picked: ReadonlySet<string>, shown: readonly string[], on: boolean): Set<string> {
  const next = new Set(picked);
  for (const id of shown) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** "3 parts", "1 line". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
