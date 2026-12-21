import { describe, expect, it } from 'vitest';
import type { PicklistEntry } from '@/dash/picklistClient';
import { mergePicklists, samePicklist } from '@/dash/picklistMerge';

/** "254" = 1st list, "254b" = 2nd list, "254x" = do not pick, "254:note" adds a note. */
function list(...specs: string[]): PicklistEntry[] {
  return specs.map((spec) => {
    const [id, note = null] = spec.split(':');
    return {
      teamNumber: parseInt(id, 10),
      tier: null,
      note,
      dnp: id.endsWith('x'),
      tierType: id.endsWith('b') ? 'second' : null,
    };
  });
}
function show(entries: PicklistEntry[]): string[] {
  return entries.map(
    (e) =>
      `${e.teamNumber}${e.dnp ? 'x' : e.tierType === 'second' ? 'b' : ''}${e.note ? `:${e.note}` : ''}`,
  );
}
const merge = (base: string[], mine: string[], theirs: string[]): string[] =>
  show(mergePicklists(list(...base), list(...mine), list(...theirs)));

describe('mergePicklists', () => {
  it("keeps a teammate's whole list when a stale tab saves one note", () => {
    expect(
      merge(
        ['254', '1678'],
        ['254:ok', '1678'],
        ['118', '254', '1678:battery problems', '9999x'],
      ),
    ).toEqual(['118', '254:ok', '1678:battery problems', '9999x']);
  });

  it('keeps teams both leads added, next to the neighbor each was added under', () => {
    expect(merge(['1', '2', '3'], ['1', '10', '2', '3'], ['1', '2', '3', '20'])).toEqual([
      '1', '10', '2', '3', '20',
    ]);
    // Added at the very top, and added to a list that was empty before.
    expect(merge(['1', '2'], ['9', '1', '2'], ['2', '1'])).toEqual(['2', '9', '1']);
    expect(merge([], ['3'], ['1', '2'])).toEqual(['1', '2', '3']);
  });

  it('keeps removals from either side', () => {
    expect(merge(['1', '2', '3'], ['1', '3'], ['1', '2', '3', '4'])).toEqual(['1', '3', '4']);
    expect(merge(['1', '2', '3'], ['1:x', '2', '3'], ['1', '3'])).toEqual(['1:x', '3']);
  });

  it('keeps a team one lead removed when the other wrote a note on it', () => {
    expect(merge(['1', '2'], ['1', '2:fast'], ['1'])).toEqual(['1', '2:fast']);
    expect(merge(['1', '2'], ['1'], ['1', '2:fast'])).toEqual(['1', '2:fast']);
  });

  it('takes the reordered side, mine when both reordered', () => {
    expect(merge(['1', '2', '3'], ['3', '1', '2'], ['1', '2', '3', '4'])).toEqual([
      '3', '4', '1', '2',
    ]);
    expect(merge(['1', '2', '3'], ['1:x', '2', '3'], ['3', '2', '1'])).toEqual(['3', '2', '1:x']);
    expect(merge(['1', '2', '3'], ['3', '1', '2'], ['2', '1', '3'])).toEqual(['3', '1', '2']);
  });

  it('merges fields separately and prefers mine when both changed the same one', () => {
    const base: PicklistEntry[] = [{ teamNumber: 1, tier: null, note: null }];
    expect(
      mergePicklists(
        base,
        [{ teamNumber: 1, tier: 'A', note: null }],
        [{ teamNumber: 1, tier: null, note: 'theirs' }],
      ),
    ).toMatchObject([{ teamNumber: 1, tier: 'A', note: 'theirs' }]);
    expect(merge(['1:old'], ['1:mine'], ['1:theirs'])).toEqual(['1:mine']);
    expect(merge(['1:old'], ['1'], ['1:old', '2'])).toEqual(['1', '2']); // a cleared note stays cleared
  });

  it('do not pick from either side takes the team off both lists', () => {
    expect(merge(['1', '1b', '2'], ['1:fast', '1b', '2'], ['2', '1x'])).toEqual(['2', '1x']);
    expect(merge(['1', '2'], ['2', '1x'], ['1:fast', '2'])).toEqual(['2', '1x']);
    // Clearing the mark sticks when nobody else touched it.
    expect(merge(['1x', '2'], ['1', '2'], ['1x', '2', '3'])).toEqual(['1', '2', '3']);
  });

  it('merges the two lists separately', () => {
    expect(merge(['1', '2', '3b'], ['1', '2', '3b', '1b'], ['2', '1', '3b'])).toEqual([
      '2', '1', '3b', '1b',
    ]);
  });

  it('returns the only changed side, or the shared result when both match', () => {
    // Deterministic pseudo-random lists, compared as whole lists.
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const random = (): PicklistEntry[] => {
      const slot = new Map<number, string>();
      for (let i = next(8); i > 0; i -= 1) {
        slot.set(1 + next(9), ['', 'b', 'x'][next(3)] + ['', ':a', ':b'][next(3)]);
      }
      return list(...[...slot].map(([team, rest]) => `${team}${rest}`));
    };
    for (let i = 0; i < 500; i += 1) {
      const base = random();
      const other = random();
      expect(samePicklist(mergePicklists(base, other, base), other)).toBe(true);
      expect(samePicklist(mergePicklists(base, base, other), other)).toBe(true);
      expect(samePicklist(mergePicklists(base, other, other), other)).toBe(true);
    }
  });
});

describe('samePicklist', () => {
  it('ignores missing optional fields and how the lists are interleaved', () => {
    expect(
      samePicklist(
        [{ teamNumber: 1 }, { teamNumber: 2, tierType: 'second' }, { teamNumber: 3, tierType: 'first' }],
        list('1', '3', '2b'),
      ),
    ).toBe(true);
    expect(samePicklist(list('1', '2'), list('2', '1'))).toBe(false);
    expect(samePicklist(list('1'), list('1b'))).toBe(false);
    expect(samePicklist(list('1'), list('1:x'))).toBe(false);
  });
});
