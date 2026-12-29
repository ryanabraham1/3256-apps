import 'fake-indexeddb/auto';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// --- mock the globally active event resolver ---
const useActiveEventMock = vi.fn();
vi.mock('@/dash/useActiveEvent', () => ({
  useActiveEvent: () => useActiveEventMock(),
}));

// --- mock the supabase client; fetchCoverage queries `assignment` +
// `match_scouting_report`, both .select(...).eq('event_key', key). ---
const from = vi.fn();
const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({
  supabase: { from: (...a: unknown[]) => from(...a), rpc: (...a: unknown[]) => rpc(...a) },
}));

import { ServerCoverage, SyncPanel } from '@/sync/SyncPanel';
import { db, saveMatchupNoteLocal, writeBoardRecords } from '@/db/localStore';

type Row = Record<string, unknown>;

// Build a query-chain mock: .select(...).eq(...) resolves to { data, error }.
function tableMock(data: Row[]) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: data[0] ?? null, error: null })),
    then: (
      resolve: (value: { data: Row[]; error: null }) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise.resolve({ data, error: null }).then(resolve, reject),
  };
  return chain;
}

function wireTables(assignments: Row[], reports: Row[], notes: Row[] = []) {
  from.mockImplementation((t: string) => {
    if (t === 'assignment') return tableMock(assignments);
    if (t === 'match_scouting_report') return tableMock(reports);
    if (t === 'matchup_note') return tableMock(notes);
    return tableMock([]);
  });
}

beforeEach(async () => {
  await db.matchupNotes.clear();
  await db.strategyCanvas.clear();
  await db.boardRecords.clear();
  useActiveEventMock.mockReset();
  from.mockReset();
  rpc.mockReset();
  useActiveEventMock.mockReturnValue({
    eventKey: '2026demo',
    loading: false,
    authoritative: true,
  });
  wireTables([], []);
});

afterEach(() => vi.restoreAllMocks());

describe('SyncPanel and ServerCoverage', () => {
  it('shows how much was scouted next to what is waiting and failed', async () => {
    render(
      <MemoryRouter>
        <SyncPanel scouted={7} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('my-data-scouted')).toHaveTextContent('7');
    expect(screen.getByTestId('sync-summary-waiting')).toHaveTextContent('0');
    expect(screen.getByTestId('sync-status-now')).toBeInTheDocument();
    expect(screen.getByTestId('sync-qr-send')).toHaveAttribute('href', '/qr/send');
  });

  it('shows a no-active-event empty state', async () => {
    useActiveEventMock.mockReturnValue({
      eventKey: null,
      loading: false,
      authoritative: true,
    });
    render(
      <MemoryRouter>
        <ServerCoverage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/no active event/i)).toBeInTheDocument();
  });

  it('computes per-match received vs expected coverage', async () => {
    wireTables(
      [
        { match_key: 'qm1', target_team_number: 254, scout_id: 's1' },
        { match_key: 'qm1', target_team_number: 1678, scout_id: 's2' },
        { match_key: 'qm1', target_team_number: 100, scout_id: 's3' },
      ],
      [
        {
          match_key: 'qm1',
          target_team_number: 254,
          scout_id: 's1',
          server_received_at: '2026-06-23T10:00:00Z',
        },
        {
          match_key: 'qm1',
          target_team_number: 1678,
          scout_id: 's2',
          server_received_at: '2026-06-23T10:05:00Z',
        },
      ]
    );
    render(
      <MemoryRouter>
        <ServerCoverage />
      </MemoryRouter>,
    );
    const row = await screen.findByTestId('sync-match-qm1');
    // 2 of the 3 assigned reports have arrived
    expect(row).toHaveTextContent('2/3');
  });

  it('flags a missing assigned report', async () => {
    wireTables(
      [
        { match_key: 'qm2', target_team_number: 254, scout_id: 's1' },
        { match_key: 'qm2', target_team_number: 1678, scout_id: 's2' },
      ],
      [
        {
          match_key: 'qm2',
          target_team_number: 254,
          scout_id: 's1',
          server_received_at: '2026-06-23T11:00:00Z',
        },
      ]
    );
    render(
      <MemoryRouter>
        <ServerCoverage />
      </MemoryRouter>,
    );
    const row = await screen.findByTestId('sync-match-qm2');
    expect(row).toHaveTextContent('1/2');
    // the missing assigned target is surfaced
    expect(row).toHaveTextContent(/missing/i);
    expect(row).toHaveTextContent('1678');
  });

  it.each(['assignment', 'match_scouting_report'])(
    'says coverage could not load when the %s read fails, and recovers on reconnect',
    async (broken) => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const assignments = [{ match_key: 'qm2', target_team_number: 254, scout_id: 's1' }];
      from.mockImplementation((t: string) => {
        const chain = tableMock(t === 'assignment' ? assignments : []);
        if (t !== broken) return chain;
        return {
          ...chain,
          select: () => ({
            eq: () => {
              const failed = Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
              return Object.assign(failed, { eq: () => failed });
            },
          }),
        };
      });
      render(
        <MemoryRouter>
          <ServerCoverage />
        </MemoryRouter>,
      );
      expect(await screen.findByTestId('sync-coverage-failed')).toBeInTheDocument();
      expect(screen.queryByText(/missing/i)).toBeNull();

      wireTables(assignments, []);
      onLine.mockReturnValue(true);
      act(() => void window.dispatchEvent(new Event('online')));
      expect(await screen.findByTestId('sync-match-qm2')).toHaveTextContent('0/1');
      expect(screen.queryByTestId('sync-coverage-failed')).toBeNull();
    },
  );

  it('lists failed board items as one entry, with retry and discard', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const rows = ['a', 'b'].map((id) => ({ id, data: { id }, deleted: false }));
    await writeBoardRecords('2026demo', rows, 'error');
    render(
      <MemoryRouter>
        <SyncPanel scouted={0} />
      </MemoryRouter>,
    );
    const entry = await screen.findByTestId('local-outbox-deadletter');
    expect(entry).toHaveTextContent("Ryan's Board · 2026demo · 2 items");
    expect(screen.queryByTestId('local-outbox-fix')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('sync-summary-failed')).toHaveTextContent('1'));

    rpc.mockResolvedValue({ data: { ok: true, rejected: [] }, error: null });
    fireEvent.click(screen.getByTestId('local-outbox-retry'));
    await waitFor(() => expect(screen.queryByTestId('local-outbox-deadletter')).toBeNull());
    await waitFor(async () =>
      expect((await db.boardRecords.toArray()).map((r) => r.syncState)).toEqual(['synced', 'synced']),
    );
    expect(rpc).toHaveBeenCalledWith('upsert_board_records', {
      p_board_key: '2026demo',
      p_records: [{ id: 'a' }, { id: 'b' }],
    });
  });

  it('inspects and explicitly chooses between local/server conflict versions', async () => {
    await saveMatchupNoteLocal({
      key: '2026demo:-1:254',
      eventKey: '2026demo',
      ourTeam: -1,
      oppTeam: 254,
      note: 'Local plan',
      updatedAt: '2026-07-10T12:00:00.000Z',
      authorScoutId: null,
      syncState: 'error',
      syncAttempts: 0,
      lastSyncError: 'changed on another device',
      recoveryIssue: {
        kind: 'conflict',
        code: 'MATCHUP_NOTE_CONFLICT',
        detectedAt: '2026-07-10T12:01:00.000Z',
        serverRevision: 2,
      },
    });
    wireTables([], [], [{
      event_key: '2026demo',
      our_team: -1,
      opp_team: 254,
      note: 'Server plan',
      row_revision: 2,
      updated_at: '2026-07-10T12:01:00.000Z',
      author_scout_id: null,
      deleted: false,
    }]);
    render(
      <MemoryRouter>
        <SyncPanel scouted={0} />
      </MemoryRouter>,
    );

    const recovery = await screen.findByTestId('local-recovery-deadletter');
    expect(recovery).toHaveTextContent(/not being shown as the shared version/i);
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    const inspector = await screen.findByTestId('local-recovery-inspector');
    expect(inspector).toHaveTextContent('Local plan');
    await waitFor(() => expect(inspector).toHaveTextContent('Server plan'));
    expect(screen.getByRole('button', { name: /use server/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /use local/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /merge/i })).toBeEnabled();
  });
});
