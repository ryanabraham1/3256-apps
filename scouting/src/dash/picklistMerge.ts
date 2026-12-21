// src/dash/picklistMerge.ts
// Three-way merge for the shared picklist, so two leads editing at once keep each
// other's work. `base` is what this device last saw on the server, `mine` is that
// list with this device's edits, `theirs` is what the server holds now. Pure.
import type { PicklistEntry } from '@/dash/picklistClient';

type Slot = 'first' | 'second' | 'dnp';
// Canonical storage order: 1st list, 2nd list, then the do-not-pick markers.
const SLOTS: Slot[] = ['first', 'second', 'dnp'];

function slotOf(e: PicklistEntry): Slot {
  if (e.dnp) return 'dnp';
  return e.tierType === 'second' ? 'second' : 'first';
}

/** One list's entries by team, in order. */
function bySlot(entries: PicklistEntry[], slot: Slot): Map<number, PicklistEntry> {
  return new Map(entries.filter((e) => slotOf(e) === slot).map((e) => [e.teamNumber, e]));
}

function sameText(a: PicklistEntry, b: PicklistEntry): boolean {
  return (a.tier ?? null) === (b.tier ?? null) && (a.note ?? null) === (b.note ?? null);
}

/** Same teams in the same order on every list, with the same tiers and notes. */
export function samePicklist(a: PicklistEntry[], b: PicklistEntry[]): boolean {
  return SLOTS.every((slot) => {
    const left = [...bySlot(a, slot).values()];
    const right = [...bySlot(b, slot).values()];
    return (
      left.length === right.length &&
      left.every((e, i) => e.teamNumber === right[i].teamNumber && sameText(e, right[i]))
    );
  });
}

/** Both sides have the team: take whichever side changed each field, mine if both did. */
function mergeEntry(
  base: PicklistEntry | undefined,
  mine: PicklistEntry,
  theirs: PicklistEntry,
): PicklistEntry {
  const pick = (field: 'tier' | 'note'): string | null =>
    (mine[field] ?? null) !== (base?.[field] ?? null)
      ? (mine[field] ?? null)
      : (theirs[field] ?? null);
  return { ...theirs, tier: pick('tier'), note: pick('note') };
}

/**
 * Order one list. The side that reordered it wins (mine if both did); a team only
 * the other side has goes back in next to its neighbor from that side.
 */
function mergeOrder(base: number[], mine: number[], theirs: number[], keep: Set<number>): number[] {
  const iReordered =
    mine.filter((t) => base.includes(t)).join() !== base.filter((t) => mine.includes(t)).join();
  const [lead, other] = iReordered ? [mine, theirs] : [theirs, mine];
  const out = lead.filter((t) => keep.has(t));
  other.forEach((team, i) => {
    if (!keep.has(team) || out.includes(team)) return;
    const above = other.slice(0, i).reverse().find((t) => out.includes(t));
    const below = other.slice(i + 1).find((t) => out.includes(t));
    let at = out.length;
    if (above != null) at = out.indexOf(above) + 1;
    else if (below != null) at = out.indexOf(below);
    out.splice(at, 0, team);
  });
  return out;
}

/**
 * Apply this device's edits (`base` -> `mine`) on top of `theirs`. A team one side
 * removed stays removed unless the other side edited it, and a do-not-pick mark
 * from either side takes the team off both lists.
 */
export function mergePicklists(
  base: PicklistEntry[],
  mine: PicklistEntry[],
  theirs: PicklistEntry[],
): PicklistEntry[] {
  const merged = new Map<Slot, PicklistEntry[]>();
  for (const slot of SLOTS) {
    const b = bySlot(base, slot);
    const m = bySlot(mine, slot);
    const t = bySlot(theirs, slot);
    const kept = new Map<number, PicklistEntry>();
    for (const team of new Set([...m.keys(), ...t.keys()])) {
      const [was, my, their] = [b.get(team), m.get(team), t.get(team)];
      if (my && their) {
        kept.set(team, mergeEntry(was, my, their));
        continue;
      }
      // Only one side still has it: it was added or edited there, or the other side removed it.
      const only = (my ?? their) as PicklistEntry;
      if (!was || !sameText(only, was)) kept.set(team, only);
    }
    const order = mergeOrder([...b.keys()], [...m.keys()], [...t.keys()], new Set(kept.keys()));
    merged.set(slot, order.map((team) => kept.get(team) as PicklistEntry));
  }
  const dnp = merged.get('dnp') ?? [];
  const blocked = new Set(dnp.map((e) => e.teamNumber));
  const picks = [...(merged.get('first') ?? []), ...(merged.get('second') ?? [])];
  return [...picks.filter((e) => !blocked.has(e.teamNumber)), ...dnp];
}
