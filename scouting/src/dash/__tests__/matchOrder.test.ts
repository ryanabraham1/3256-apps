import { describe, expect, it } from 'vitest';
import { matchOptionLabel } from '@/dash/matchOrder';
import type { MatchRow } from '@/dash/useEventData';

describe('matchOptionLabel', () => {
  it('names a second robot by its letter', () => {
    const row = {
      match_key: '2026evt_qm4', comp_level: 'qm', match_number: 4, scheduled_time: null,
      red1: 254, red2: 100254, red3: null, blue1: 3256, blue2: null, blue3: null,
      actual_red_score: null, actual_blue_score: null,
    } as MatchRow;
    expect(matchOptionLabel(row)).toBe('Qual 4 — R 254/254B vs B 3256');
  });
});
