// src/dash/__tests__/exportDash.test.ts
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import type { PicklistEntry } from '@/dash/picklistClient';
import { picklistToCsv, downloadText } from '@/dash/exportDash';

describe('picklistToCsv', () => {
  it('emits the expected header row', () => {
    expect(picklistToCsv([]).split('\n')[0]).toBe('rank,teamNumber,tier,note,tierType,dnp');
  });

  it('numbers ranks 1-based and escapes notes containing commas and quotes', () => {
    const entries: PicklistEntry[] = [
      { teamNumber: 254, tier: 'A', note: 'great, "elite" shooter' },
      { teamNumber: 1678, tier: null, note: null },
    ];
    const lines = picklistToCsv(entries).split('\n');
    expect(lines[0]).toBe('rank,teamNumber,tier,note,tierType,dnp');
    // rank is 1-based; note with comma + quote is wrapped and internal quotes doubled.
    // tierType empty + dnp false by default.
    expect(lines[1]).toBe('1,254,A,"great, ""elite"" shooter",,false');
    // null tier/note serialize to empty fields.
    expect(lines[2]).toBe('2,1678,,,,false');
  });

  it('emits tierType and dnp columns when set', () => {
    const entries: PicklistEntry[] = [
      { teamNumber: 254, tier: 'A', note: 'x', tierType: 'first', dnp: true },
    ];
    const lines = picklistToCsv(entries).split('\n');
    expect(lines[1]).toBe('1,254,A,x,first,true');
  });

  it('writes a lettered second robot by its printed number', () => {
    const lines = picklistToCsv([{ teamNumber: 100254, tier: null, note: null }]).split('\n');
    expect(lines[1]).toBe('1,254B,,,,false');
  });

  it('defaults emit empty tierType and false dnp', () => {
    const lines = picklistToCsv([{ teamNumber: 7, tier: null, note: null }]).split('\n');
    expect(lines[1]).toBe('1,7,,,,false');
  });

  it('wraps fields containing newlines', () => {
    const line = picklistToCsv([{ teamNumber: 7, tier: null, note: 'line1\nline2' }]).split('\n');
    // The newline lives inside a quoted field, so splitting on \n yields the open quote.
    expect(line[1]).toBe('1,7,,"line1');
    expect(line[2]).toBe('line2",,false');
  });
});

describe('downloadText', () => {
  let createObjectURL: Mock<(object: Blob | MediaSource) => string>;
  let revokeObjectURL: Mock<(url: string) => void>;
  let clickSpy: Mock<() => void>;
  let originalCreate: typeof URL.createObjectURL;
  let originalRevoke: typeof URL.revokeObjectURL;

  beforeEach(() => {
    createObjectURL = vi.fn(() => 'blob:mock-url');
    revokeObjectURL = vi.fn();
    originalCreate = URL.createObjectURL;
    originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;

    clickSpy = vi.fn();
    // Intercept the temporary anchor's click so jsdom doesn't navigate.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(clickSpy);
  });

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
  });

  it('creates an object URL, clicks an anchor, and revokes the URL', () => {
    downloadText('picklist.csv', 'text/csv', 'rank,teamNumber\n1,254');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toContain('text/csv');

    expect(clickSpy).toHaveBeenCalledTimes(1);

    // The URL must be revoked (no leak).
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });
});
