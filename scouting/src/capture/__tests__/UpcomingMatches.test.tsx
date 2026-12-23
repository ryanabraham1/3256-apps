import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const matchRows = [
  {
    match_key: '2026demo_qm5',
    event_key: '2026demo',
    comp_level: 'qm',
    match_number: 5,
    scheduled_time: null,
    predicted_time: null,
    red1: 254, red2: 1678, red3: 100,
    blue1: 200, blue2: 300, blue3: 400,
    actual_red_score: null, actual_blue_score: null,
    winner: null, result_synced_at: null,
  },
];

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => Promise.resolve({ data: matchRows, error: null }) }),
    }),
  },
}));

vi.mock('@/dash/proxies', () => ({
  nexusGet: () => Promise.resolve({ available: false }),
  syncEventResults: () => Promise.resolve(),
}));

import { db } from '@/db/localStore';
import {
  matchLabelFromKey,
  shortMatchLabelFromKey,
  UpcomingMatches,
} from '@/capture/UpcomingMatches';

describe('match labels from a key', () => {
  it('names qualification and playoff matches', () => {
    expect(matchLabelFromKey('2026casnv_qm73')).toBe('Qualification 73');
    expect(matchLabelFromKey('2026casnv_sf3m1')).toBe('Semifinal 3');
    expect(matchLabelFromKey('2026casnv_sf3m2')).toBe('Semifinal 3-2');
    // Every final is set 1, so the game number is the one people use.
    expect(matchLabelFromKey('2026casnv_f1m2')).toBe('Final 2');
    expect(shortMatchLabelFromKey('2026casnv_sf3m1')).toBe('Semi 3');
    expect(matchLabelFromKey('mystery')).toBe('mystery');
  });
});

describe('UpcomingMatches', () => {
  beforeEach(() => {
    vi.spyOn(db.cachedMatches, 'where').mockImplementation(() => {
      throw new Error('IndexedDB unavailable');
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('loads the schedule from the network when the cache cannot be read', async () => {
    render(
      <MemoryRouter>
        <UpcomingMatches
          eventKey="2026demo"
          assignments={[
            {
              match_key: '2026demo_qm5',
              alliance_color: 'red',
              station: 1,
              target_team_number: 254,
              event_key: '2026demo',
            },
          ]}
          onStart={() => {}}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Qualification 5')).toBeInTheDocument();
  });
});
