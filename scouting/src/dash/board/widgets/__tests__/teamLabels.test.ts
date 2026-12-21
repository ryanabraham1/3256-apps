// src/dash/board/widgets/__tests__/teamLabels.test.ts
// Offseason second robots are stored as 100254 and must read as 254B on the board.
import { describe, expect, it } from 'vitest';
import type { BoardData } from '../data';
import { teamLinkSpecs } from '../Explorers';
import { WIDGETS } from '../registry';

const data = { baseTeam: 3256, matches: [], eventKey: '2026mttd' } as unknown as BoardData;

describe('team labels on the board', () => {
  it.each(['teamNotes', 'reports', 'pit', 'robotPhoto', 'matchVideo', 'autoPath', 'stats', 'team', 'nextMatch'] as const)(
    'the %s card is titled 254B',
    (kind) => {
      const title = WIDGETS[kind].title({ team: 100254 }, data);
      expect(title).toContain('254B');
      expect(title).not.toContain('100254');
    },
  );

  it('keeps the wording for our own team and for no team', () => {
    expect(WIDGETS.team.title({ team: 'base' }, data)).toBe('Team · 3256 (us)');
    expect(WIDGETS.pit.title({ team: null }, data)).toBe('— · pit report');
    expect(WIDGETS.reports.title({ team: 'all' }, data)).toBe('Scouting · all teams');
  });

  it('names 254B in the link labels but still links to the stored number', () => {
    for (const link of teamLinkSpecs(100254)) {
      expect(link.label).toContain('254B');
      expect(link.config).toEqual({ team: 100254 });
    }
  });
});
