import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { TeamLink } from '@/components/ui/TeamLink';
import { cn } from '@/lib/utils';
import { formatMatchKeyRaw, formatMatchShort } from '@/lib/formatMatch';
import { downloadText } from './exportDash';
import {
  byTeam,
  DEFENSE_SECONDS,
  distribution,
  fuelChange,
  keys,
  measures,
  pathCsv,
  videoCsv,
  type Measure,
  type VideoRow,
} from './videoStats';
import { useVideoStats } from './useVideoStats';
import type { AutoScoutResultRow } from './autoScoutClient';
import type { MatchPaths } from './robotPaths';

export const numberText = (value?: number | null) => (value == null ? '—' : value.toFixed(1));
export const videoSelect = 'min-h-11 min-w-0 rounded-lg border border-border bg-background px-2 text-sm';
export const videoPanel = 'min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 text-sm sm:p-5';

export function VideoNotes() {
  return (
    <details className="text-xs leading-relaxed text-muted-foreground">
      <summary className="cursor-pointer py-1 font-medium text-foreground">How to read video estimates</summary>
      <p>
        Uncertain identities and robots seen under 30% of play are omitted. Dashes mean unknown. Fuel fed counts
        pieces, not separate passes. Attempts include misses.
      </p>
      <p>
        Distance and zone times cover observed play only. Speed uses consecutive positions, including stops. Still
        means within one foot for at least 3 seconds, which can include scoring.
      </p>
      <p>
        Close defense requires 60% shared teleop coverage. Both robots must be past neutral on the opponent’s side
        and within five feet. Stops of 15 seconds are excluded for defenders. Defended is the other robot’s time.
        Proximity cannot establish intent or effectiveness.
      </p>
    </details>
  );
}

export function VideoDownloads({ name, rows }: { name: string; rows: VideoRow[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      Video estimates
      <Button
        variant="outline"
        size="sm"
        onClick={() => downloadText(name + '-video.csv', 'text/csv', videoCsv(rows))}
      >
        CSV
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          downloadText(name + '-video.json', 'application/json', JSON.stringify({ measures, rows }, null, 2))
        }
      >
        JSON
      </Button>
    </div>
  );
}

export function VideoProgress({ stats }: { stats: ReturnType<typeof useVideoStats> }) {
  if (!stats.remaining) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {stats.failed ? 'Some matches are unavailable.' : 'Reading video estimates…'} {stats.remaining} remaining.{' '}
      {stats.failed && (
        <Button size="sm" variant="outline" onClick={stats.retry}>
          Retry
        </Button>
      )}
    </p>
  );
}

export function VideoMatrix({ columns }: { columns: { team: number; side: string; rows: VideoRow[] }[] }) {
  return (
    <>
      {columns.length >= 4 && (
        <p className="text-xs text-muted-foreground sm:hidden">
          Swipe the table to see all {columns.length} robots →
        </p>
      )}
      <div className="max-w-full overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-xs tabular-nums sm:text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 bg-card py-2 text-left">Measure</th>
              {columns.map((c) => (
                <th
                  key={c.team}
                  className={cn('border-b-2 px-2 py-2', c.side === 'red' ? 'border-red-400' : 'border-blue-400')}
                >
                  <TeamLink team={c.team} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => {
              const values = columns.map((c) => distribution(c.rows, key)?.average);
              if (values.every((v) => v == null)) return null;
              return (
                <tr key={key} className="border-b border-border/60">
                  <th className="sticky left-0 bg-card py-2 pr-3 text-left font-normal text-muted-foreground">
                    {measures[key]}
                  </th>
                  {values.map((v, i) => (
                    <td className="px-2 font-mono" key={i}>
                      {numberText(v)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function MatchMeasures({ rows, paths }: { rows: VideoRow[]; paths: MatchPaths }) {
  if (!rows.length) return null;
  const columns = rows
    .map((r) => ({ team: r.team, side: r.alliance, rows: [r] }))
    .sort((a, b) => b.side.localeCompare(a.side));
  return (
    <div className="mt-5 min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Robots in this match</h3>
        <VideoDownloads name={rows[0].match} rows={rows} />
      </div>
      <VideoMatrix columns={columns} />
      <Button
        variant="outline"
        size="sm"
        onClick={() => downloadText(rows[0].match + '-paths.csv', 'text/csv', pathCsv(paths, rows))}
      >
        Download observed paths · CSV
      </Button>
      <VideoNotes />
    </div>
  );
}

export function Dots({
  values,
  min = 0,
  max,
  highlight,
  band,
}: {
  values: number[];
  min?: number;
  max: number;
  highlight: number;
  band?: [number, number];
}) {
  const pos = (v: number) => (100 * (v - min)) / (max - min || 1);
  return (
    <span aria-hidden className="relative mx-1 block h-6 min-w-0">
      <span className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground/40" />
      {band && (
        <span
          className="absolute top-1 h-4 rounded-sm bg-sky-400/25"
          style={{ left: pos(band[0]) + '%', width: pos(band[1]) - pos(band[0]) + '%' }}
        />
      )}
      {values.map((v, i) => (
        <span
          key={i}
          className="absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-300/80"
          style={{ left: pos(v) + '%' }}
        />
      ))}
      <span
        className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-energy ring-1 ring-background"
        style={{ left: pos(highlight) + '%' }}
      />
    </span>
  );
}

function TeamNumbers({ rows, team }: { rows: VideoRow[]; team: number }) {
  const groups = byTeam(rows);
  const own = groups.get(team);
  if (!own) return <p>No reliable video measurements for this team yet.</p>;
  const change = fuelChange(own);
  const facts: [Measure, string][] = [];
  const fuel = distribution(own, 'fuel');
  if (fuel)
    facts.push([
      'fuel',
      'Estimated fuel averaged ' +
        numberText(fuel.average) +
        ' across ' +
        fuel.matches.length +
        ' tracked matches.',
    ]);
  if (change)
    facts.push([
      'fuel',
      'Fuel averaged ' +
        numberText(change.early) +
        ' in the first ' +
        change.n +
        ' tracked quals and ' +
        numberText(change.late) +
        ' in the last ' +
        change.n +
        '.',
    ]);
  const defense = distribution(own, 'defense');
  if (defense)
    facts.push([
      'defense',
      'Close defense reached ' +
        DEFENSE_SECONDS +
        ' seconds in ' +
        defense.matches.filter((m) => m.value >= DEFENSE_SECONDS).length +
        ' of ' +
        defense.matches.length +
        ' measured matches.',
    ]);
  const distance = distribution(own, 'distance');
  if (distance)
    facts.push([
      'distance',
      'The camera tracked an average of ' + numberText(distance.average) + ' m of driving per measured match.',
    ]);
  return (
    <div className="space-y-3 text-sm">
      <h3 className="font-semibold">
        Video estimates · {own.length} measured {own.length === 1 ? 'match' : 'matches'}
      </h3>
      <p>
        {facts.map(([key, text]) => (
          <a
            key={text}
            href={'#video-' + key}
            onClick={() => {
              document.getElementById('video-' + key)?.setAttribute('open', '');
            }}
            className="underline decoration-brand/50 underline-offset-4 hover:text-brand"
          >
            {text}{' '}
          </a>
        ))}
      </p>
      <p className="text-xs text-muted-foreground">
        Team average in orange · other teams in blue · highest first. Open a measure for match estimates.
      </p>
      {keys.map((k) => {
        const stat = distribution(own, k);
        if (!stat) return null;
        const all = [...groups.values()].flatMap((list) => {
          const avg = distribution(list, k)?.average;
          return avg == null ? [] : [avg];
        });
        return (
          <details
            key={k}
            id={'video-' + k}
            className="scroll-mt-16 border-b border-border pb-1 target:bg-muted/60"
          >
            <summary className="grid cursor-pointer grid-cols-[7.5rem_1fr_3rem_3.5rem] items-center gap-1 py-1 text-xs sm:grid-cols-[10rem_1fr_5rem_5rem] sm:text-sm">
              <span>{measures[k]}</span>
              <Dots values={all} max={Math.max(...all)} highlight={stat.average} />
              <strong className="text-right font-mono text-energy">{numberText(stat.average)}</strong>
              <span className="text-right tabular-nums">
                #{1 + all.filter((v) => v > stat.average).length}/{all.length}
              </span>
            </summary>
            <div className="flex flex-wrap gap-2 py-2">
              {stat.matches.map((m) => (
                <a
                  key={m.match}
                  href={'/analysis?tab=match&match=' + encodeURIComponent(m.match)}
                  className="rounded-md bg-muted px-2 py-2 text-xs"
                  title={formatMatchKeyRaw(m.match)}
                >
                  {formatMatchShort(m.match)} · {numberText(m.value)}
                </a>
              ))}
            </div>
          </details>
        );
      })}
      <VideoNotes />
    </div>
  );
}

function TeamComparison({ team, results }: { team: number; results: AutoScoutResultRow[] }) {
  const stats = useVideoStats(results);
  return (
    <>
      <VideoProgress stats={stats} />
      {(!stats.remaining || stats.failed) && <TeamNumbers rows={stats.rows} team={team} />}
    </>
  );
}

export function TeamVideo({ team, results }: { team: number; results: AutoScoutResultRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <Button variant="outline" className="w-full" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide video comparison' : 'Compare video estimates with the event'}
      </Button>
      {open && <TeamComparison team={team} results={results} />}
    </div>
  );
}
