import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as EventData from '@/dash/useEventData';

vi.mock('@/dash/useTeamPit', () => ({ useEventPits: () => ({ data: new Map() }) }));
vi.mock('@/dash/picklistClient', () => ({ getPicklist: async () => [], getCachedPicklist: () => [] }));
vi.mock('@/dash/useEventData', async (importOriginal) => {
  const query = (data: unknown) => () => ({ data, isLoading: false });
  const teams = [1, 2, 3, 4, 5, 6];
  return {
    ...(await importOriginal<typeof EventData>()),
    useEventTeams: query([]),
    useEventMatches: query([]),
    useEventReports: query([]),
    useMatchupNotes: query(new Map()),
    useEventScouts: query([]),
    useEventAssignments: query([]),
    useEventComponentEpas: query(undefined),
    useTbaRankings: query(null),
    useNexusEventStatus: query(undefined),
    useEventEpa: query({
      epaByTeam: new Map(teams.map((t) => [t, t <= 3 ? 40 : 30])),
      available: true,
      source: 'local',
      varianceByTeam: new Map(teams.map((t) => [t, 1])),
      bayesCal: { c: 1.25, mean: 100, sd: 40 },
    }),
  };
});

import { BoardDataProvider, useBoardData } from '../data';

describe('board predictions', () => {
  it('uses playoff noise for a playoff match, like the Strategy tab', () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <BoardDataProvider eventKey="2026evt">{children}</BoardDataProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useBoardData(), { wrapper });
    const qual = result.current.predict([1, 2, 3], [4, 5, 6], 'qm')!;
    const playoff = result.current.predict([1, 2, 3], [4, 5, 6], 'sf')!;
    expect(playoff.redWinProb).toBeGreaterThan(qual.redWinProb);
  });
});
