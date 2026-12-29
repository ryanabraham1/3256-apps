import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { formatTeam } from '@/lib/teamKey';
import { SegmentedToggle } from '@/components/ui/SegmentedToggle';
import { Field, PathLayer } from './RobotPathViewer';
import { matchTraces, type MatchPaths } from './robotPaths';
import { enoughCoverage, releases, type VideoRow } from './videoStats';

interface Props {
  paths: MatchPaths;
  rows: VideoRow[];
  version: string;
}

export function VideoReleases(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="space-y-3 text-sm">
      <summary className="cursor-pointer py-2 font-semibold">Where robots attempted to score or feed</summary>
      {open && <ReleaseMaps {...props} />}
    </details>
  );
}

function ReleaseMaps({ paths, rows, version }: Props) {
  const match = rows[0].match;
  const [period, setPeriod] = useState<'auto' | 'teleop'>('auto');
  const query = useQuery({
    queryKey: ['autoscout', 'releases', match, version],
    staleTime: Infinity,
    queryFn: async () => {
      // Only on request and only one match. Discard non-launch events and raw camera metadata.
      const { data, error } = await supabase
        .from('autoscout_result')
        .select('events:envelope->match->events, auto_end:envelope->match->clock->auto_end_vt')
        .eq('match_key', match)
        .eq('imported_at', version)
        .maybeSingle();
      if (error) throw error;
      const result = data as unknown as { events: Parameters<typeof releases>[0]; auto_end: number } | null;
      if (!result || !Array.isArray(result.events) || typeof result.auto_end !== 'number') return [];
      return releases(result.events, result.auto_end - paths.auto_s, paths, rows);
    },
  });
  const traces = matchTraces(paths).filter(
    (t) => rows.some((r) => r.team === Number(t.label)) && enoughCoverage(t, period),
  );
  return (
    <>
      <SegmentedToggle
        ariaLabel="Release period"
        size="default"
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'auto', label: 'Auto' },
          { value: 'teleop', label: 'Teleop' },
        ]}
      />
      <p className="text-xs text-muted-foreground">
        <span className="text-yellow-300">● Attempt</span> · <span className="text-sky-300">● Feed</span> ·
        estimated release positions, including inactive shots. Times are seconds from period start. Some releases
        are missed.
      </p>
      {query.isError ? (
        <p>Couldn’t load release positions.</p>
      ) : !query.data ? (
        <p>Loading…</p>
      ) : !traces.length ? (
        <p>Too little coverage in this period.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {traces.map((trace) => {
            const team = Number(trace.label);
            const marks = query.data.filter(
              (m) => m.team === team && (period === 'auto' ? m.time < paths.auto_s : m.time >= paths.teleop_s),
            );
            const from = period === 'auto' ? 0 : paths.teleop_s;
            return (
              <div key={team} className="space-y-1">
                <strong>{formatTeam(team)}</strong>
                <Field timing={paths} picture>
                  <PathLayer traces={[trace]} period={period} />
                  {marks.map((m, i) => (
                    <circle
                      key={i}
                      cx={m.x}
                      cy={m.y}
                      r={0.17}
                      fill={m.fed ? '#7dd3fc' : '#fde047'}
                      stroke="#09090b"
                      strokeWidth={0.04}
                    />
                  ))}
                </Field>
                <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                  {!marks.length && 'No release position recorded'}
                  {[false, true].map((fed) => {
                    const times = [
                      ...new Set(marks.filter((m) => m.fed === fed).map((m) => Math.floor(m.time - from))),
                    ];
                    return times.length ? (
                      <span key={String(fed)} className={fed ? 'text-sky-300' : 'text-yellow-300'}>
                        {fed ? 'Feed' : 'Attempt'} · {times.join(', ')} s
                      </span>
                    ) : null;
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
