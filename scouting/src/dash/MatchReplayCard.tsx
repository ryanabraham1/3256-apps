// src/dash/MatchReplayCard.tsx — the match in 3D, from what Auto-Scout measured. The viewer
// (src/replay3d, three.js) downloads only when a replay is opened. While the page knows where the
// match starts in the video, the video is the replay's clock and the replay's controls drive it.
import { useEffect, useRef, useState } from 'react';
import { Box, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAutoScoutResults } from '@/dash/autoScoutClient';
import { createVideoClock, hasReplayField, useMatchReplay, videoStart } from '@/dash/matchReplay';
import type { MatchPlayer } from '@/dash/MatchVideo';
import type { Replay, ReplayHandle } from '@/replay3d/viewer.js';

export interface MatchReplayCardProps {
  eventKey: string;
  matchKey: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  player: MatchPlayer | null;
  /** The page's video sync: where match t=0 is in the video, 0 when not synced. */
  offsetSeconds: number;
  /** Auto-Scout knows where the match starts in this video: the rest of the page can use it too. */
  onVideoStart: (seconds: number) => void;
}

/** True when a 3D replay can be offered: a processed match of a game the viewer has a field for. */
export function useHasReplay(eventKey: string, matchKey: string | null): boolean {
  const { data: results } = useAutoScoutResults(eventKey);
  return hasReplayField(eventKey) && !!results?.some((r) => r.match_key === matchKey);
}

export function MatchReplayCard(props: MatchReplayCardProps): JSX.Element | null {
  const { eventKey, matchKey, open, onOpenChange, player, offsetSeconds, onVideoStart } = props;
  const { data: results } = useAutoScoutResults(eventKey);
  const version = results?.find((r) => r.match_key === matchKey)?.imported_at;
  const { data: replay, isError, refetch } = useMatchReplay(matchKey, version, open);
  const start = open && replay && player ? videoStart(replay, player.videoId, offsetSeconds) : null;
  const linked = start != null;
  // Once per video, so that Reset on the page still resets.
  useEffect(() => {
    if (start != null && offsetSeconds === 0) onVideoStart(start);
  }, [linked, matchKey]);
  if (!version || !hasReplayField(eventKey)) return null;

  if (!open) {
    return (
      <Button
        variant="outline"
        // Above the video, which can fill the whole screen.
        className="order-first h-11 w-full gap-2 sm:w-auto sm:justify-self-end"
        data-testid="match-replay-open"
        onClick={() => onOpenChange(true)}
      >
        <Box className="size-5 text-brand" /> Watch in 3D
      </Button>
    );
  }

  let note = 'Loading…';
  if (replay) note = linked ? 'Follows the video' : 'Not linked to the video';
  return (
    <Card data-testid="match-replay" className="border-border bg-card">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 p-2 sm:p-3">
        <CardTitle className="flex items-center gap-2 text-base text-foreground">
          <Box className="size-5 text-brand" /> 3D replay
        </CardTitle>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span data-testid="match-replay-note">{note}</span>
          <Button variant="ghost" size="icon" aria-label="Close 3D replay" onClick={() => onOpenChange(false)}>
            <X className="size-5" />
          </Button>
        </span>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 p-2 pt-0 sm:p-3 sm:pt-0">
        {isError ? (
          <Message text="Couldn’t load the replay." onRetry={() => void refetch()} />
        ) : replay === null ? (
          <Message text="Auto-Scout has no robot paths for this match, so there is nothing to replay." />
        ) : replay ? (
          <ReplayStage key={`${matchKey}-${linked}`} replay={replay} player={linked ? player : null} start={start ?? 0} />
        ) : (
          <Message text="Loading the replay…" />
        )}
        {replay && !linked && player ? (
          <p className="px-1 text-xs text-muted-foreground">
            To play them together, stop the video where auto starts and press Sync to match start.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

const YOUTUBE_MAX_RATE = 2;
const STAGE = 'h-[26rem] max-h-[80vh] w-full overflow-hidden rounded-lg sm:h-auto sm:aspect-video';

function Message({ text, onRetry }: { text: string; onRetry?: () => void }): JSX.Element {
  return (
    <div className={`${STAGE} flex flex-col items-center justify-center gap-3 bg-muted/20 p-4 text-center text-sm text-muted-foreground`}>
      <span>{text}</span>
      {onRetry ? <Button variant="outline" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

function ReplayStage({ replay, player, start }: {
  replay: Replay;
  /** Set when the video is the clock. */
  player: MatchPlayer | null;
  start: number;
}): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<'no-webgl' | 'load' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const startRef = useRef(start);
  startRef.current = start;
  const ctl = player?.ctl;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let gone = false;
    let frame = 0;
    let handle: ReplayHandle | null = null;

    const follow = (to: ReplayHandle) => {
      if (!ctl) return;
      const clock = createVideoClock();
      let playing: boolean | null = null;
      let rate = 0;
      const tick = () => {
        frame = requestAnimationFrame(tick);
        const now = ctl.read();
        if (!now) return;
        if (now.rate !== rate) to.setRate((rate = now.rate));
        to.seek(clock(now, performance.now()) - startRef.current);
        if (now.playing === playing) return;
        playing = now.playing;
        if (playing) to.play();
        else to.pause();
      };
      tick();
    };

    const reading = ctl?.read();
    import('@/replay3d/viewer.js')
      .then(({ mountReplay }) =>
        gone
          ? null
          : mountReplay(root, {
              replay,
              fallback: false,
              ...(ctl && {
                clock: 'host' as const,
                time: reading ? reading.seconds - startRef.current : 0,
                onRequestPlay: ctl.play,
                onRequestPause: ctl.pause,
                onRequestSeek: (s: number) => ctl.seekTo(s + startRef.current),
                // The replay's speeds go on to 4x, which YouTube refuses: start over at the slowest.
                onRequestRate: (rate: number) => ctl.setRate(rate > YOUTUBE_MAX_RATE ? 0.5 : rate),
              }),
            }),
      )
      .then((mounted) => {
        if (gone) mounted?.destroy();
        else if (!mounted) setFailed('no-webgl');
        else follow((handle = mounted));
      })
      .catch(() => {
        if (!gone) setFailed('load');
      });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      handle?.destroy();
    };
  }, [replay, ctl, attempt]);

  if (failed === 'no-webgl') {
    return <Message text="This device can’t draw 3D. Robot paths, further down, plays the same match from above." />;
  }
  if (failed === 'load') {
    return (
      <Message
        text="Couldn’t load the 3D viewer. It downloads the first time a replay is opened, so it needs a connection."
        onRetry={() => {
          setFailed(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return <div ref={rootRef} data-testid="match-replay-stage" className={STAGE} />;
}
