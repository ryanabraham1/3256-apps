import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { AutoScoutResultRow } from './autoScoutClient';
import type { MatchPaths } from './robotPaths';
import { videoRows, type VideoRow } from './videoStats';

type IndexRow = Pick<AutoScoutResultRow, 'match_key' | 'imported_at'>;
type Match = AutoScoutResultRow & { paths: MatchPaths | null };

// Scan keys only. A season is opt-in, and only offered when another event has results.
export function useSeasonIndex(eventKey: string) {
  const year = eventKey.slice(0, 4);
  return useQuery({
    queryKey: ['autoscout', 'season-index', year],
    queryFn: async () => {
      const index: IndexRow[] = [];
      for (;;) {
        const { data, error } = await supabase
          .from('autoscout_result')
          .select('match_key, imported_at')
          .like('event_key', year + '%')
          .order('match_key')
          .range(index.length, index.length + 499);
        if (error) throw error;
        index.push(...data);
        if (data.length < 500) return index;
      }
    },
  });
}

// Coalesce cache misses across mounted views. Only the six compact estimates per
// match reach React Query/IndexedDB. A new import invalidates just that match.
interface Pending {
  row: IndexRow;
  resolve: (value: VideoRow[]) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
}
const pending: Pending[] = [];
let reading = false;
async function readBatches() {
  if (reading) return;
  reading = true;
  while (pending.length) {
    const batch = pending.splice(0, 6).filter((p) => !p.signal.aborted);
    if (!batch.length) continue;
    try {
      const { data, error } = await supabase
        .from('autoscout_result')
        .select(
          'match_key, imported_at, teams:envelope->match->teams, identity_conf:envelope->match->identity_conf, paths:envelope->match->paths',
        )
        .in(
          'match_key',
          batch.map((p) => p.row.match_key),
        );
      if (error) throw error;
      const matches = data as unknown as Match[];
      for (const p of batch) {
        const match = matches.find((m) => m.match_key === p.row.match_key && m.imported_at === p.row.imported_at);
        if (!match) p.reject(new Error('Video results changed. Refresh to update.'));
        else p.resolve(videoRows(match, match.paths));
      }
    } catch (e) {
      batch.forEach((p) => p.reject(e));
    }
  }
  reading = false;
}

export function useVideoStats(index: IndexRow[]) {
  const client = useQueryClient();
  const queries = useQueries({
    queries: index.map((row) => ({
      queryKey: ['autoscout', 'video-stats-v2', row.match_key, row.imported_at],
      staleTime: Infinity,
      retry: false,
      networkMode: 'online' as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        const paths = client.getQueryData<MatchPaths | null>([
          'autoscout',
          'paths',
          'match',
          row.match_key,
          row.imported_at,
        ]);
        if (paths !== undefined && 'teams' in row) return videoRows(row as AutoScoutResultRow, paths);
        return new Promise<VideoRow[]>((resolve, reject) => {
          pending.push({ row, resolve, reject, signal });
          queueMicrotask(readBatches);
        });
      },
    })),
  });
  const missing = queries.filter((q) => !q.data);
  return {
    rows: queries.flatMap((q) => q.data ?? []),
    remaining: missing.length,
    failed: missing.some((q) => q.isError || q.isPaused),
    retry: () => missing.forEach((q) => void q.refetch()),
  };
}
