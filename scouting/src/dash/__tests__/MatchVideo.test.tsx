// src/dash/__tests__/MatchVideo.test.tsx
// MatchVideo lazily fetches the TBA match object for a matchKey and embeds the
// first youtube video as a responsive 16:9 iframe. Tests mock tbaGetOptional +
// isUnavailable and cover the video, loading, no-video, unavailable-sentinel,
// and (defensive) error states. Each test uses a fresh QueryClient so queries
// don't share cache.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const tbaGetOptionalMock = vi.fn();
vi.mock('@/dash/proxies', () => ({
  tbaGetOptional: (path: string) => tbaGetOptionalMock(path),
  isUnavailable: (b: unknown) =>
    typeof b === 'object' && b !== null && (b as { available?: unknown }).available === false,
}));

import MatchVideo from '@/dash/MatchVideo';

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  cleanup();
  tbaGetOptionalMock.mockReset();
});

describe('MatchVideo', () => {
  it('embeds the first youtube video as a 16:9 iframe', async () => {
    tbaGetOptionalMock.mockResolvedValue({
      videos: [
        { type: 'tba', key: 'whatever' },
        { type: 'youtube', key: 'dQw4w9WgXcQ' },
      ],
    });
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-frame')).toBeTruthy());
    const frame = getByTestId('match-video-frame') as HTMLIFrameElement;
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.src).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(tbaGetOptionalMock).toHaveBeenCalledWith('/match/2026casnv_qm1');
  });

  it('enables the JS API on the embed when an onTimeMs callback is supplied', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'dQw4w9WgXcQ' }] });
    const onTimeMs = vi.fn();
    const { getByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" onTimeMs={onTimeMs} />,
    );
    await waitFor(() => expect(getByTestId('match-video-frame')).toBeTruthy());
    const frame = getByTestId('match-video-frame') as HTMLIFrameElement;
    // enablejsapi=1 is required for the IFrame Player API to read currentTime.
    expect(frame.src).toContain('enablejsapi=1');
    expect(frame.src).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ');
  });

  it('starts at the time in a TBA video key and still enables the JS API', async () => {
    // TBA appends the start time to the key of a video cut from a longer stream.
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'dQw4w9WgXcQ?t=5025' }] });
    const { getByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" onTimeMs={vi.fn()} />,
    );
    await waitFor(() => expect(getByTestId('match-video-frame')).toBeTruthy());
    const src = new URL((getByTestId('match-video-frame') as HTMLIFrameElement).src);
    expect(src.pathname).toBe('/embed/dQw4w9WgXcQ');
    expect(src.searchParams.get('enablejsapi')).toBe('1');
    expect(src.searchParams.get('start')).toBe('5025');
    expect(getByTestId('match-video-yt-link').getAttribute('href')).toBe(
      'https://youtu.be/dQw4w9WgXcQ?t=5025',
    );
  });

  it('still renders the embed gracefully when the YT API never loads', async () => {
    // jsdom has no window.YT — the player never attaches, but the iframe and the
    // surrounding UI must render fine (no playhead, no throw).
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'dQw4w9WgXcQ' }] });
    const onTimeMs = vi.fn();
    const { getByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" onTimeMs={onTimeMs} />,
    );
    await waitFor(() => expect(getByTestId('match-video-frame')).toBeTruthy());
    expect(onTimeMs).not.toHaveBeenCalled();
  });

  it('hands over the player once it can be controlled, and takes it back', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'dQw4w9WgXcQ?t=60' }] });
    const player = {
      getCurrentTime: vi.fn(() => 61.5),
      getPlayerState: vi.fn(() => 1),
      getPlaybackRate: vi.fn(() => 2),
      setPlaybackRate: vi.fn(),
      playVideo: vi.fn(() => {
        throw new Error('torn down');
      }),
      pauseVideo: vi.fn(),
      destroy: vi.fn(),
    };
    window.YT = {
      Player: function (_el: unknown, opts: { events?: { onReady?: (e: { target: object }) => void } }) {
        setTimeout(() => opts.events?.onReady?.({ target: player }));
        return player;
      } as never,
    };
    const onPlayer = vi.fn();
    const view = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" onTimeMs={vi.fn()} onPlayer={onPlayer} />);
    await waitFor(() => expect(onPlayer).toHaveBeenCalled());
    const { videoId, ctl } = onPlayer.mock.calls[0][0];
    expect(videoId).toBe('dQw4w9WgXcQ');
    expect(ctl.read()).toEqual({ seconds: 61.5, playing: true, rate: 2 });
    ctl.pause();
    ctl.setRate(1.5);
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.5);
    expect(() => ctl.play()).not.toThrow();
    player.getCurrentTime.mockReturnValue(NaN);
    expect(ctl.read()).toBeNull();
    view.unmount();
    expect(onPlayer).toHaveBeenLastCalledWith(null);
    delete window.YT;
  });

  it('gives each match its own player frame', async () => {
    // The YouTube player stays bound to the video its iframe first loaded, so a
    // reused iframe would keep reporting (and seeking) the previous match.
    tbaGetOptionalMock.mockImplementation(async (path: string) => ({
      videos: [{ type: 'youtube', key: path.endsWith('qm1') ? 'videoOne' : 'videoTwo' }],
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const video = (matchKey: string) => (
      <QueryClientProvider client={client}>
        <MatchVideo matchKey={matchKey} onTimeMs={vi.fn()} />
      </QueryClientProvider>
    );
    const src = () => (view.getByTestId('match-video-frame') as HTMLIFrameElement).src;
    const view = render(video('2026casnv_qm2'));
    await waitFor(() => expect(src()).toContain('videoTwo'));
    view.rerender(video('2026casnv_qm1'));
    await waitFor(() => expect(src()).toContain('videoOne'));
    // Both are cached now, so switching back goes straight from one video to the other.
    const first = view.getByTestId('match-video-frame');
    view.rerender(video('2026casnv_qm2'));
    expect(src()).toContain('videoTwo');
    expect(view.getByTestId('match-video-frame')).not.toBe(first);
  });

  it('shows a loading state before data resolves', () => {
    tbaGetOptionalMock.mockReturnValue(new Promise(() => {}));
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    expect(getByTestId('match-video-loading')).toBeTruthy();
  });

  it('shows "No video available" when there are no youtube videos', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'tba', key: 'x' }] });
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-none')).toBeTruthy());
  });

  it('shows "No video available" when videos is missing', async () => {
    tbaGetOptionalMock.mockResolvedValue({});
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-none')).toBeTruthy());
  });

  it('shows an error state on a forced query rejection (retained defensive branch)', async () => {
    // tbaGetOptional never rejects in production (it degrades to the sentinel),
    // so this exercises the retained belt-and-suspenders query.isError branch
    // via a forced mock rejection — no longer reflects real proxy behavior.
    tbaGetOptionalMock.mockRejectedValue(new Error('boom'));
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-error')).toBeTruthy());
  });

  it('shows the unavailable note when TBA returns the { available:false } sentinel', async () => {
    tbaGetOptionalMock.mockResolvedValue({ available: false });
    const { getByTestId, queryByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" />,
    );
    await waitFor(() => expect(getByTestId('match-video-unavailable')).toBeTruthy());
    // The calm info note must NOT be the louder error state.
    expect(queryByTestId('match-video-error')).toBeNull();
  });

  it('renders a Watch-on-YouTube link when a video exists', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'dQw4w9WgXcQ' }] });
    const { getByTestId } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-yt-link')).toBeTruthy());
    const link = getByTestId('match-video-yt-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('shows the "appears 1–4h after the match" hint in the no-video state', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'tba', key: 'x' }] });
    const { getByTestId, getByText } = renderWithClient(<MatchVideo matchKey="2026casnv_qm1" />);
    await waitFor(() => expect(getByTestId('match-video-none')).toBeTruthy());
    expect(getByText(/1.4h after the match/)).toBeTruthy();
  });
});

describe('MatchVideo livestream fallback', () => {
  const target = {
    videoId: 'streamVid',
    matchStartMs: 1_000_000,
    approximate: false,
    streamStartMs: 0,
    t0Seconds: 1000,
  };

  it('embeds the event stream at the match start (with a lead) when TBA has no video', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [] });
    const onStreamActive = vi.fn();
    const { getByTestId, queryByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" stream={{ target }} onStreamActive={onStreamActive} />,
    );
    await waitFor(() => expect(getByTestId('match-video-stream-frame')).toBeTruthy());
    const frame = getByTestId('match-video-stream-frame') as HTMLIFrameElement;
    expect(frame.src).toContain('https://www.youtube.com/embed/streamVid');
    expect(frame.src).toContain('start=995'); // t0 - 5s lead
    expect(frame.src).toContain('enablejsapi=1');
    expect(queryByTestId('match-video-none')).toBeNull();
    expect(getByTestId('match-video-stream-note').textContent).toContain('livestream from this match');
    expect(getByTestId('match-video-stream-link').getAttribute('href')).toBe(
      'https://youtu.be/streamVid?t=995',
    );
    expect(onStreamActive).toHaveBeenLastCalledWith(true);
  });

  it('still embeds the stream (unseeked) and explains when it is not calibrated', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [] });
    const { getByTestId } = renderWithClient(
      <MatchVideo
        matchKey="2026casnv_qm1"
        stream={{ target: { ...target, streamStartMs: null, t0Seconds: null } }}
      />,
    );
    await waitFor(() => expect(getByTestId('match-video-stream-frame')).toBeTruthy());
    const frame = getByTestId('match-video-stream-frame') as HTMLIFrameElement;
    expect(frame.src).not.toContain('start=');
    expect(getByTestId('match-video-stream-note').textContent).toContain('not calibrated');
  });

  it('labels an estimated start honestly', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [] });
    const { getByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" stream={{ target: { ...target, approximate: true } }} />,
    );
    await waitFor(() => expect(getByTestId('match-video-stream-frame')).toBeTruthy());
    expect(getByTestId('match-video-stream-note').textContent).toContain('estimated');
  });

  it('prefers a real TBA match video over the stream and reports stream inactive', async () => {
    tbaGetOptionalMock.mockResolvedValue({ videos: [{ type: 'youtube', key: 'realVid' }] });
    const onStreamActive = vi.fn();
    const { getByTestId, queryByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" stream={{ target }} onStreamActive={onStreamActive} />,
    );
    await waitFor(() => expect(getByTestId('match-video-frame')).toBeTruthy());
    expect(queryByTestId('match-video-stream-frame')).toBeNull();
    expect(onStreamActive).toHaveBeenLastCalledWith(false);
  });

  it('falls back to the stream when TBA is offline', async () => {
    tbaGetOptionalMock.mockResolvedValue({ available: false });
    const { getByTestId, queryByTestId } = renderWithClient(
      <MatchVideo matchKey="2026casnv_qm1" stream={{ target }} />,
    );
    await waitFor(() => expect(getByTestId('match-video-stream-frame')).toBeTruthy());
    expect(queryByTestId('match-video-unavailable')).toBeNull();
  });
});
