import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ maybeSingle: vi.fn(), columns: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: (c: string) => { db.columns(c); return { eq: () => ({ maybeSingle: db.maybeSingle }) }; } }) },
}));
vi.mock('@/dash/autoScoutClient', () => ({
  useAutoScoutResults: () => ({ data: [{ match_key: '2025x_qm1', imported_at: 'v1' }] }),
}));
const mountReplay = vi.hoisted(() => vi.fn());
vi.mock('@/replay3d/viewer.js', async (original) => ({
  ...(await original<typeof import('@/replay3d/viewer.js')>()),
  mountReplay,
}));

import { MatchReplayCard } from '../MatchReplayCard';
import { createVideoClock, hasReplayField, videoStart } from '../matchReplay';
import type { Replay } from '@/replay3d/viewer.js';

const match = {
  match_key: '2025x_qm1',
  event_key: '2025x',
  year: 2025,
  red: [254, 1678, 971],
  blue: [581, 846, 100],
  video: 'abc',
  clock: { auto_len: 15, teleop_len: 135, auto_end_vt: 25, teleop_end_vt: 163 },
  teams: {},
  events: [],
  paths: {
    hz: 5, field: [17.55, 8.05], auto_s: 15, teleop_s: 18, end_s: 153,
    robots: { frc254: { alliance: 'red', seen: 0.5, runs: [[0, [100, 200, 120, 200]]] } },
  },
};
const replay = (id: string | null) => ({ video: { id, start_s: 10 } }) as Replay;
const handle = () => ({ seek: vi.fn(), play: vi.fn(), pause: vi.fn(), setRate: vi.fn(), destroy: vi.fn() });

describe('where the match starts in the video', () => {
  it('uses the scoreboard reading only for the video Auto-Scout analyzed', () => {
    expect(videoStart(replay('abc'), 'abc', 0)).toBe(10);
    expect(videoStart(replay('abc?t=90'), 'abc', 0)).toBe(10);
    expect(videoStart(replay('abc'), 'other', 0)).toBeNull();
    expect(videoStart(replay(null), 'abc', 0)).toBeNull();
  });

  it('lets a sync on the page win', () => {
    expect(videoStart(replay('abc'), 'abc', 12.5)).toBe(12.5);
    expect(videoStart(replay(null), 'stream', 4000)).toBe(4000);
  });

  it('has a field for 2025 and 2026', () => {
    expect(['2024casj', '2025casj', '2026cc', '2027cc'].map(hasReplayField)).toEqual([false, true, true, false]);
  });
});

describe('video clock', () => {
  it('runs smoothly between the reports of a playing video', () => {
    const clock = createVideoClock();
    let last = clock({ seconds: 20, playing: true, rate: 1 }, 0);
    for (let ms = 16; ms <= 3000; ms += 16) {
      const reported = 20 + Math.floor(ms / 250) * 0.25;
      const t = clock({ seconds: reported, playing: true, rate: 1 }, ms);
      expect(t - last).toBeGreaterThan(0);
      expect(t - last).toBeLessThan(0.07);
      last = t;
    }
    expect(Math.abs(last - 23)).toBeLessThan(0.1);
  });

  it('follows a seek at once and stands still when paused', () => {
    const clock = createVideoClock();
    clock({ seconds: 20, playing: true, rate: 1 }, 0);
    expect(clock({ seconds: 80, playing: true, rate: 1 }, 16)).toBe(80);
    expect(clock({ seconds: 80.1, playing: false, rate: 1 }, 500)).toBe(80.1);
    expect(clock({ seconds: 80.1, playing: false, rate: 1 }, 5000)).toBe(80.1);
  });
});

describe('MatchReplayCard', () => {
  const show = (over: Partial<Parameters<typeof MatchReplayCard>[0]> = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const props = { eventKey: '2025x', matchKey: '2025x_qm1', open: true, onOpenChange: vi.fn(), onVideoStart: vi.fn(), player: null, offsetSeconds: 0, ...over };
    return { props, ...render(<QueryClientProvider client={client}><MatchReplayCard {...props} /></QueryClientProvider>) };
  };
  beforeEach(() => {
    mountReplay.mockReset().mockResolvedValue(handle());
    db.columns.mockReset();
    db.maybeSingle.mockReset().mockResolvedValue({ data: { match }, error: null });
  });

  it('downloads nothing until it is opened', () => {
    const { props } = show({ open: false });
    expect(db.columns).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('match-replay-open'));
    expect(props.onOpenChange).toHaveBeenCalledWith(true);
  });

  it('is not offered for a match that was not processed, or a game without a field', () => {
    expect(show({ matchKey: '2025x_qm2', open: false }).container.innerHTML).toBe('');
    expect(show({ eventKey: '2024x', open: false }).container.innerHTML).toBe('');
  });

  it('plays on its own clock when the video is another one', async () => {
    const ctl = { seekTo: vi.fn(), play: vi.fn(), pause: vi.fn(), setRate: vi.fn(), read: vi.fn() };
    show({ player: { videoId: 'other', ctl } });
    await waitFor(() => expect(mountReplay).toHaveBeenCalled());
    expect(mountReplay.mock.calls[0][1].clock).toBeUndefined();
    expect(screen.getByTestId('match-replay-note').textContent).toBe('Not linked to the video');
    expect(ctl.read).not.toHaveBeenCalled();
  });

  it('follows the video it was made from, and its controls act on that video', async () => {
    const mounted = handle();
    mountReplay.mockResolvedValue(mounted);
    let playing = true;
    const ctl = {
      seekTo: vi.fn(), play: vi.fn(), pause: vi.fn(), setRate: vi.fn(),
      read: vi.fn(() => ({ seconds: 40, playing, rate: 1.5 })),
    };
    const { unmount, props } = show({ player: { videoId: 'abc', ctl } });
    await waitFor(() => expect(mounted.play).toHaveBeenCalled());
    const opts = mountReplay.mock.calls[0][1];
    expect(opts).toMatchObject({ clock: 'host', time: 30, fallback: false });
    expect(mounted.seek.mock.calls[0][0]).toBe(30);
    expect(props.onVideoStart).toHaveBeenCalledWith(10);
    expect(mounted.setRate).toHaveBeenCalledWith(1.5);
    opts.onRequestSeek(50);
    expect(ctl.seekTo).toHaveBeenCalledWith(60);
    [2, 4].forEach(opts.onRequestRate);
    expect(ctl.setRate.mock.calls).toEqual([[2], [0.5]]);
    playing = false;
    await waitFor(() => expect(mounted.pause).toHaveBeenCalled());
    unmount();
    expect(mounted.destroy).toHaveBeenCalled();
  });

  it('says so when a result has no paths, and when the device has no WebGL', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: { match: { ...match, paths: undefined } }, error: null });
    const first = show();
    await screen.findByText(/nothing to replay/);
    first.unmount();
    mountReplay.mockResolvedValue(null);
    show();
    await screen.findByText(/can’t draw 3D/);
  });

  it('can retry a viewer that did not download', async () => {
    mountReplay.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    show();
    await screen.findByText(/needs a connection/);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    await waitFor(() => expect(mountReplay).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('match-replay-stage')).toBeTruthy();
  });
});
