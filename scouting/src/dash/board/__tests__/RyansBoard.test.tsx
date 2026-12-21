// The mounted board: catching up on changes realtime missed, and keeping open
// text when the lead leaves.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db/localStore';
import { queryClient } from '@/lib/queryPersist';
import type { BoardRecord } from '../model';

const server = vi.hoisted(() => ({
  records: [] as unknown[],
  status: (_s: string): void => {},
}));

vi.mock('@/lib/supabase', () => {
  const channel = {
    on: () => channel,
    subscribe: (cb: (s: string) => void) => {
      server.status = cb;
      return channel;
    },
    send: vi.fn(),
    track: vi.fn(),
    presenceState: () => ({}),
  };
  return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('@/dash/board/cloud', () => ({
  fetchBoardRecords: async () => server.records,
  useBoardSyncState: () => 'synced',
}));
vi.mock('@/sync/useSync', () => ({ useSync: () => ({}) }));
vi.mock('@/dash/useEventData', () => ({ useEventMatches: () => ({ data: [] }) }));
// The widgets and search read live event data; this test is about the canvas.
vi.mock('@/dash/board/widgets/data', () => ({
  BoardDataProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/dash/board/widgets/WidgetFrame', () => ({ WidgetFrame: () => null }));
vi.mock('@/dash/board/widgets/WidgetInspector', () => ({ WidgetInspector: () => null }));
vi.mock('@/dash/board/widgets/WidgetTray', () => ({ WidgetTray: () => null }));
vi.mock('@/dash/board/BoardTopBar', () => ({ BoardTopBar: () => null }));
vi.mock('@/dash/board/Spotlight', () => ({ Spotlight: () => null, useSearchContext: () => ({}) }));

import RyansBoard from '../RyansBoard';
import type { BoardEditor } from '../editor';

const EVENT = '2026demo';
const text = (id: string, body: string): BoardRecord => ({
  id, type: 'text', x: 0, y: 0, w: 200, h: 30, z: 1, rev: 1, by: 'teammate',
  text: body, color: 'white', size: 'm', align: 'start',
});
const board = (): BoardEditor =>
  (window as unknown as { __ryansBoard: BoardEditor }).__ryansBoard;
const texts = (): string[] =>
  [...board().shapes.values()].map((s) => (s.type === 'text' ? s.text : s.type));

async function openBoard() {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <RyansBoard eventKey={EVENT} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.getByTestId('board-canvas')).toBeTruthy());
  act(() => server.status('SUBSCRIBED'));
  await waitFor(() => expect(texts()).toEqual(['Plan A']));
  return view;
}

beforeAll(() => {
  class RO {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver ??= RO;
  // jsdom has no canvas; the ink layer skips painting without a context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
beforeEach(async () => {
  await db.boardRecords.clear();
  server.records = [text('s:a', 'Plan A')];
});
afterEach(cleanup);

describe('RyansBoard', () => {
  it('catches up when realtime reconnects', async () => {
    await openBoard();
    act(() => server.status('CHANNEL_ERROR'));
    server.records = [...server.records, text('s:b', 'Added while we were cut off')];
    act(() => server.status('SUBSCRIBED'));
    await waitFor(() => expect(texts()).toContain('Added while we were cut off'));
  });

  it('catches up when a hidden tab is looked at again', async () => {
    await openBoard();
    server.records = [...server.records, text('s:b', 'Added while the tab was parked')];
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(texts()).toContain('Added while the tab was parked'));
  });

  it('saves the open text box when the lead leaves the board', async () => {
    const view = await openBoard();
    act(() => board().beginTextAt({ x: 300, y: 300 }));
    fireEvent.change(view.getByRole('textbox', { name: 'Text' }), {
      target: { value: 'Defend 254' },
    });
    view.unmount();
    await waitFor(async () => {
      const saved = (await db.boardRecords.toArray()).map((r) => (r.data as { text?: string }).text);
      expect(saved).toContain('Defend 254');
    });
  });
});
