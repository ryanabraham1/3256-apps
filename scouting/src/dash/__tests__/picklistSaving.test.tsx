// The picklist's save path end to end: the real PicklistView, picklistClient and
// merge against an in-memory `picklist` table, plus what the Draft tab then shows.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryPersist';
import { picklistServer, type PicklistServer } from './picklistServer';

let server: PicklistServer;
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => server.from(table) } }));
vi.mock('@/dash/autoScoutClient', () => ({ useAutoScoutResults: () => ({ data: [] }) }));
vi.mock('@/dash/useEventData', () => {
  const teams = [118, 254, 1678, 9999].map((n) => ({ team_number: n, nickname: `Team ${n}` }));
  const none = { data: [], isLoading: false };
  const allTeams = { data: teams, isLoading: false };
  const epa = { data: { epaByTeam: new Map(teams.map((t) => [t.team_number, 10])), available: true, source: 'match13' } };
  return {
    useEventReports: () => none,
    useEventMatches: () => none,
    useEventTeams: () => allTeams,
    useEventEpa: () => epa,
    useEventComponentEpas: () => ({ data: undefined }),
    useTbaRankings: () => ({ data: undefined }),
  };
});

import DraftBoardView from '@/dash/DraftBoardView';
import PicklistView from '@/dash/PicklistView';

const EVENT = '2026casnv';
const inApp = (view: JSX.Element): JSX.Element => (
  <QueryClientProvider client={queryClient}>{view}</QueryClientProvider>
);
const wait = (ms: number): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

async function openPicklist(): Promise<RenderResult> {
  const view = render(inApp(<PicklistView eventKey={EVENT} />));
  await waitFor(() => expect(view.getByTestId('pick-row-254')).toBeTruthy());
  return view;
}
const noteOf = (view: RenderResult, team: number): string =>
  (view.getByTestId(`pick-note-${team}`) as HTMLInputElement).value;
function setNote(view: RenderResult, team: number, value: string): void {
  fireEvent.change(view.getByTestId(`pick-note-${team}`), { target: { value } });
}

beforeEach(async () => {
  cleanup();
  await wait(0);
  localStorage.clear();
  queryClient.clear();
  server = picklistServer();
  server.put(EVENT, [{ teamNumber: 254 }, { teamNumber: 1678 }]);
});

describe('picklist saving', () => {
  it('saves an edit made just before leaving the tab', async () => {
    const view = await openPicklist();
    setNote(view, 254, 'swerve broken');
    view.unmount();
    await waitFor(() => expect(server.teams(EVENT)).toEqual(['254:swerve broken', '1678']));
  });

  it('saves edits queued behind a slow save when the lead leaves', async () => {
    const view = await openPicklist();
    let finishFirst!: () => void;
    server.beforeWrite = () => new Promise<void>((resolve) => (finishFirst = resolve));
    setNote(view, 254, 'one');
    await wait(600);
    server.beforeWrite = () => {};
    setNote(view, 1678, 'two');
    await wait(600);
    view.unmount();
    await act(async () => finishFirst());
    await waitFor(() => expect(server.teams(EVENT)).toEqual(['254:one', '1678:two']));
  });

  it('saves right away when the tablet is put away', async () => {
    const view = await openPicklist();
    setNote(view, 254, 'late');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }
    expect(server.teams(EVENT)).toEqual(['254:late', '1678']);
  });

  it('keeps edits it could not save and sends them on the next visit', async () => {
    const view = await openPicklist();
    server.beforeWrite = () => {
      throw new Error('Failed to fetch');
    };
    setNote(view, 254, 'offline edit');
    view.unmount();
    await wait(0);
    expect(server.teams(EVENT)).toEqual(['254', '1678']);

    // A teammate saves while this device is offline.
    server.put(EVENT, [{ teamNumber: 118 }, { teamNumber: 254 }, { teamNumber: 1678 }]);
    server.beforeWrite = () => {};
    const back = await openPicklist();
    expect(noteOf(back, 254)).toBe('offline edit');
    await waitFor(() =>
      expect(server.teams(EVENT)).toEqual(['118', '254:offline edit', '1678']),
    );
    // Once saved it is not applied again.
    back.unmount();
    server.put(EVENT, [{ teamNumber: 254, note: 'teammate' }]);
    const later = await openPicklist();
    expect(noteOf(later, 254)).toBe('teammate');
  });

  it("merges a teammate's newer list into a stale tab, on the server and on screen", async () => {
    const view = await openPicklist();
    server.put(EVENT, [
      { teamNumber: 118 },
      { teamNumber: 254 },
      { teamNumber: 1678, note: 'battery problems' },
      { teamNumber: 9999, dnp: true },
    ]);
    setNote(view, 254, 'ok');
    await waitFor(() => expect(view.getByTestId('pick-row-118')).toBeTruthy(), { timeout: 2000 });
    expect(server.teams(EVENT)).toEqual(['118', '254:ok', '1678:battery problems', '9999x']);
    expect(noteOf(view, 1678)).toBe('battery problems');
    expect(view.getByTestId('pick-saved')).toBeTruthy();
  });

  it('keeps typing that lands while a merging save is in flight', async () => {
    const view = await openPicklist();
    server.put(EVENT, [{ teamNumber: 118 }, { teamNumber: 254 }, { teamNumber: 1678 }]);
    let finish!: () => void;
    server.beforeWrite = () => new Promise<void>((resolve) => (finish = resolve));
    setNote(view, 254, 'fast');
    await wait(600);
    setNote(view, 254, 'fast cycles');
    server.beforeWrite = () => {};
    await act(async () => finish());
    await waitFor(() => expect(server.teams(EVENT)).toEqual(['118', '254:fast cycles', '1678']), {
      timeout: 2000,
    });
    expect(noteOf(view, 254)).toBe('fast cycles');
  });

  it('saves an undo made while the edit was still saving', async () => {
    const view = await openPicklist();
    let finish!: () => void;
    server.beforeWrite = () => new Promise<void>((resolve) => (finish = resolve));
    fireEvent.click(view.getByTestId('pick-down-254'));
    await wait(600);
    // Back to exactly the list that was last saved.
    fireEvent.click(view.getByTestId('pick-up-254'));
    server.beforeWrite = () => {};
    await act(async () => finish());
    await waitFor(() => expect(view.queryByTestId('pick-saved')).toBeTruthy(), { timeout: 2000 });
    expect(server.writes.map((w) => w.entries.map((e) => e.teamNumber))).toEqual([
      [1678, 254],
      [254, 1678],
    ]);
    expect(server.teams(EVENT)).toEqual(['254', '1678']);
  });

  it('shows the change on Draft at once, before the save finishes', async () => {
    const draft = render(inApp(<DraftBoardView eventKey={EVENT} />));
    await waitFor(() =>
      expect(draft.getByTestId('draft-picklist-rank-254').textContent).toBe('#1'),
    );
    draft.unmount();

    const view = await openPicklist();
    let finish!: () => void;
    server.beforeWrite = () => new Promise<void>((resolve) => (finish = resolve));
    fireEvent.click(view.getByTestId('pick-remove-254'));
    fireEvent.click(view.getByTestId('epa-board-dnp-254'));
    view.unmount();
    const back = render(inApp(<DraftBoardView eventKey={EVENT} />));
    await waitFor(() => expect(back.getByTestId('draft-row-254')).toBeTruthy());
    expect(back.queryByTestId('draft-picklist-rank-254')).toBeNull();
    expect(back.getByTestId('draft-picklist-rank-1678').textContent).toBe('#1');
    await act(async () => finish());
    expect(server.teams(EVENT)).toEqual(['1678', '254x']);
  });
});
