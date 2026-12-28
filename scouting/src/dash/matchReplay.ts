// src/dash/matchReplay.ts — what the 3D replay card needs besides the viewer in src/replay3d: the
// match's result, and match time read from the video on the page.
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Replay } from '@/replay3d/viewer.js';

/** The viewer has fields for these games. */
export const hasReplayField = (eventKey: string) => /^202[56]/.test(eventKey);

/** Null: the result has no robot paths. `version` is its import time, so a recomputed match is fetched again. */
export function useMatchReplay(matchKey: string, version: string | undefined, open: boolean): UseQueryResult<Replay | null> {
  return useQuery({
    queryKey: ['autoscout', 'replay', matchKey, version],
    enabled: open && !!version,
    staleTime: Infinity,
    queryFn: async () => {
      const [{ toReplay }, { data, error }] = await Promise.all([
        import('@/replay3d/viewer.js'),
        supabase.from('autoscout_result').select('match:envelope->match').eq('match_key', matchKey).maybeSingle(),
      ]);
      if (error) throw error;
      return toReplay((data as unknown as { match: unknown } | null)?.match);
    },
  });
}

/**
 * Where AUTO starts in the video on the page, in seconds; null when nobody knows. A sync on the page
 * (pressed, or from the stream's start time) wins. Otherwise Auto-Scout read the start off the
 * scoreboard, which holds only for the very video it analyzed.
 */
export function videoStart(replay: Replay, videoId: string | null, offsetSeconds: number): number | null {
  if (offsetSeconds !== 0) return offsetSeconds;
  const analyzed = replay.video.id?.split('?')[0];
  return analyzed && analyzed === videoId ? replay.video.start_s : null;
}

export interface VideoReading {
  seconds: number;
  playing: boolean;
  rate: number;
}

const JUMP_S = 0.6;

/**
 * YouTube reports its position about four times a second. This runs on in between and leans towards
 * each new report, so robots glide; a seek is followed at once.
 */
export function createVideoClock(): (reading: VideoReading, nowMs: number) => number {
  let time = 0;
  let at: number | null = null;
  let reported = NaN;
  return ({ seconds, playing, rate }, nowMs) => {
    const expected = at == null ? NaN : time + ((nowMs - at) / 1000) * rate;
    if (!playing || !(Math.abs(seconds - expected) < JUMP_S * Math.max(1, rate))) time = seconds;
    else time = seconds === reported ? expected : expected + (seconds - expected) * 0.2;
    at = nowMs;
    reported = seconds;
    return time;
  };
}
