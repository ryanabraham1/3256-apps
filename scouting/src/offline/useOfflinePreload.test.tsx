import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreloadResult } from '@/db/preloadClient';

const preload = vi.fn();
const getMeta = vi.fn();
vi.mock('@/db/preloadClient', () => ({
  preloadEventData: (...args: unknown[]) => preload(...args),
  getPreloadMeta: (...args: unknown[]) => getMeta(...args),
}));
const online = { value: true };
vi.mock('@/sync/useOnline', () => ({ useOnline: () => online.value }));
vi.mock('@/lib/supabase', () => {
  const channel = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  };
  return {
    supabase: {
      channel: vi.fn(() => channel),
      removeChannel: vi.fn().mockResolvedValue(undefined),
    },
  };
});

import { useOfflinePreload } from './useOfflinePreload';

function result(event: string, matches: number): PreloadResult {
  return {
    ok: true,
    at: `${event}-at`,
    counts: { matches, assignments: 0, pitAssignments: 0, roster: 0, teams: 0 },
    errors: [],
  };
}

describe('useOfflinePreload event races', () => {
  beforeEach(() => {
    preload.mockReset();
    getMeta.mockReset().mockResolvedValue(undefined);
    online.value = true;
  });

  it('is not ready offline when no preload ever fully succeeded', async () => {
    online.value = false;
    const counts = { matches: 0, assignments: 0, pitAssignments: 0, roster: 0, teams: 0 };
    getMeta.mockResolvedValue({ key: '2026event', lastPreloadAt: null, counts });
    const hook = renderHook(() => useOfflinePreload('2026event'));
    await waitFor(() => expect(hook.result.current.counts).toEqual(counts));
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.lastPreloadAt).toBeNull();
  });

  it('does not publish a previous event result after the scope changes', async () => {
    const resolvers = new Map<string, (value: PreloadResult) => void>();
    preload.mockImplementation((opts?: { eventKey: string }) => {
      if (!opts) return Promise.resolve(result('unexpected', 0));
      return new Promise<PreloadResult>((resolve) => resolvers.set(opts.eventKey, resolve));
    });
    const hook = renderHook(
      ({ eventKey }) => useOfflinePreload(eventKey),
      { initialProps: { eventKey: '2026old' } },
    );
    await waitFor(() => expect(preload).toHaveBeenCalledWith({ eventKey: '2026old', scoutId: undefined }));

    hook.rerender({ eventKey: '2026new' });
    await waitFor(() => expect(preload).toHaveBeenCalledWith({ eventKey: '2026new', scoutId: undefined }));

    await act(async () => {
      resolvers.get('2026old')?.(result('2026old', 99));
      await Promise.resolve();
    });
    expect(hook.result.current.counts?.matches).not.toBe(99);

    await act(async () => {
      resolvers.get('2026new')?.(result('2026new', 7));
      await Promise.resolve();
    });
    await waitFor(() => expect(hook.result.current.counts?.matches).toBe(7));
  });
});
