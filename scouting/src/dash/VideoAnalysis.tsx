import { useState } from 'react';
import { Film } from 'lucide-react';
import { TeamLink } from '@/components/ui/TeamLink';
import { SegmentedToggle } from '@/components/ui/SegmentedToggle';
import { formatTeam } from '@/lib/teamKey';
import { formatMatchShort, isQualMatchKey } from '@/lib/formatMatch';
import { useAutoScoutResults } from './autoScoutClient';
import { useEventEpa } from './useEventData';
import { useSeasonIndex, useVideoStats } from './useVideoStats';
import {
  byTeam,
  DEFENSE_SECONDS,
  distribution,
  fuelChange,
  keys,
  measures,
  videoGame,
  type Measure,
  type VideoRow,
} from './videoStats';
import {
  Dots,
  numberText,
  VideoDownloads,
  VideoMatrix,
  VideoNotes,
  videoPanel,
  VideoProgress,
  videoSelect,
} from './VideoMeasures';

const orders = {
  average: 'Average',
  high: 'High',
  low: 'Low',
  lower: '25th percentile',
  upper: '75th percentile',
};
type Order = keyof typeof orders;
type Teams = ReturnType<typeof byTeam>;
const sections = [
  { value: 'matches', label: 'Matches' },
  { value: 'field', label: 'Field' },
  { value: 'trends', label: 'Trends' },
  { value: 'compare', label: 'Compare' },
];

function MatchDots({ groups, season }: { groups: Teams; season: boolean }) {
  const [choice, setChoice] = useState<Measure>('fuel');
  const [order, setOrder] = useState<Order>('average');
  const available = keys.filter((k) => [...groups.values()].some((list) => list.some((r) => r[k] != null)));
  const key = available.includes(choice) ? choice : available[0];
  const stats = [...groups]
    .flatMap(([team, list]) => {
      const d = distribution(list, key);
      return d ? [{ team, ...d }] : [];
    })
    .sort((a, b) => b[order] - a[order] || a.team - b.team);
  const max = Math.max(...stats.map((s) => s.high));
  return (
    <section className={videoPanel}>
      <h2 className="text-lg font-semibold">Each robot, match by match</h2>
      <div className="grid grid-cols-2 gap-2 sm:max-w-lg">
        <select
          aria-label="Video measure"
          className={videoSelect}
          value={key}
          onChange={(e) => setChoice(e.target.value as Measure)}
        >
          {available.map((k) => (
            <option key={k} value={k}>
              {measures[k]}
            </option>
          ))}
        </select>
        <select
          aria-label="Order teams by"
          className={videoSelect}
          value={order}
          onChange={(e) => setOrder(e.target.value as Order)}
        >
          {Object.entries(orders).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">
        <span className="text-sky-300">● Match</span> · <span className="text-energy">● Average</span> · shaded
        middle 50%. Open a row for values.
      </p>
      <div className="space-y-1 text-xs sm:text-sm">
        <div className="flex justify-between gap-3 text-muted-foreground">
          <span>Team</span>
          <span>0 – {numberText(max)}</span>
          <span>{orders[order]}</span>
        </div>
        {stats.map((s) => (
          <div key={s.team} className="grid grid-cols-[3.4rem_1fr] items-start gap-2 border-t border-border">
            <TeamLink className="py-3 font-semibold" team={s.team} />
            <details>
              <summary
                className="grid cursor-pointer grid-cols-[1fr_3.3rem] items-center gap-2 py-2"
                aria-label={'Matches for ' + formatTeam(s.team)}
              >
                <Dots
                  values={s.matches.map((m) => m.value)}
                  max={max}
                  highlight={s.average}
                  band={[s.lower, s.upper]}
                />
                <strong className="text-right font-mono">{numberText(s[order])}</strong>
              </summary>
              <p>
                Avg {numberText(s.average)} · Middle half {numberText(s.lower)} – {numberText(s.upper)}
              </p>
              <div className="flex flex-wrap gap-2 py-2">
                {s.matches.map((m) => {
                  const label =
                    (season ? m.match.split('_')[0] + ' ' : '') +
                    formatMatchShort(m.match) +
                    ' · ' +
                    numberText(m.value);
                  return season ? (
                    <span key={m.match} className="rounded bg-muted p-2">
                      {label}
                    </span>
                  ) : (
                    <a
                      key={m.match}
                      className="rounded bg-muted p-2 text-brand"
                      href={'/analysis?tab=match&match=' + encodeURIComponent(m.match)}
                    >
                      {label}
                    </a>
                  );
                })}
              </div>
            </details>
          </div>
        ))}
      </div>
    </section>
  );
}

const zones = { own: 'Own', neutral: 'Middle', opponent: 'Opponent' };
function FieldTime({ groups, rows }: { groups: Teams; rows: VideoRow[] }) {
  const [sort, setSort] = useState<keyof typeof zones>('own');
  const [def, setDef] = useState<'defense' | 'defended'>('defense');
  const budgets = [...groups]
    .flatMap(([team, list]) => {
      const totals = list.reduce(
        (v, r) => ({
          own: v.own + (r.own ?? 0),
          neutral: v.neutral + (r.neutral ?? 0),
          opponent: v.opponent + (r.opponent ?? 0),
        }),
        { own: 0, neutral: 0, opponent: 0 },
      );
      const all = totals.own + totals.neutral + totals.opponent;
      return all
        ? [
            {
              team,
              own: (100 * totals.own) / all,
              neutral: (100 * totals.neutral) / all,
              opponent: (100 * totals.opponent) / all,
            },
          ]
        : [];
    })
    .sort((a, b) => b[sort] - a[sort]);
  const ranked = [...groups]
    .flatMap(([team, list]) => {
      const d = distribution(list, def);
      return d ? [{ team, ...d }] : [];
    })
    .sort((a, b) => b.average - a.average);
  if (!budgets.length && !ranked.length) return <p>No zone or defense estimates available.</p>;
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      {!!budgets.length && (
        <section className={videoPanel}>
          <h2 className="text-lg font-semibold">Where robots spend the match</h2>
          <p className="text-xs text-muted-foreground">
            Share of observed time. Middle includes bumps and trenches. Choose a zone to sort.
          </p>
          <SegmentedToggle
            size="default"
            ariaLabel="Sort by zone"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'own', label: 'Own', icon: <i className="size-2 rounded-full bg-sky-400" /> },
              { value: 'neutral', label: 'Middle', icon: <i className="size-2 rounded-full bg-zinc-500" /> },
              { value: 'opponent', label: 'Opponent', icon: <i className="size-2 rounded-full bg-rose-400" /> },
            ]}
          />
          {budgets.map((b) => (
            <div key={b.team} className="grid grid-cols-[3.4rem_1fr_3rem] items-center gap-2 text-xs">
              <TeamLink team={b.team} />
              <span
                className="flex h-4 overflow-hidden rounded"
                role="img"
                aria-label={Object.entries(zones)
                  .map(([k, v]) => v + ' ' + Math.round(b[k as keyof typeof zones]) + '%')
                  .join(', ')}
              >
                <span className="bg-sky-400" style={{ width: b.own + '%' }} />
                <span className="bg-zinc-500" style={{ width: b.neutral + '%' }} />
                <span className="bg-rose-400" style={{ width: b.opponent + '%' }} />
              </span>
              <strong className="text-right font-mono">{Math.round(b[sort])}%</strong>
            </div>
          ))}
        </section>
      )}
      <section className={videoPanel}>
        <h2 className="text-lg font-semibold">Close defense</h2>
        <SegmentedToggle
          size="default"
          ariaLabel="Defense role"
          value={def}
          onChange={setDef}
          options={[
            { value: 'defense', label: 'Played' },
            { value: 'defended', label: 'Faced' },
          ]}
        />
        <p className="text-xs text-muted-foreground">
          Average seconds · orange marks {DEFENSE_SECONDS}+ seconds in a match. Ranked from three measured matches.
          Scout ratings stay separate.
        </p>
        {['Quals', 'Playoffs'].map((label) => {
          const measured = rows.filter((r) => r[def] != null && isQualMatchKey(r.match) === (label === 'Quals'));
          if (!measured.length) return null;
          const count = measured.filter((r) => r[def]! >= DEFENSE_SECONDS).length;
          return (
            <p key={label}>
              {label} · {count}/{measured.length} robot appearances reached 10 s
            </p>
          );
        })}
        {!ranked.length && <p>Too little shared teleop coverage.</p>}
        {ranked.map((d) => (
          <div key={d.team} className="grid grid-cols-[2rem_3rem_1fr_4rem] items-center gap-1 text-xs">
            <span className="text-muted-foreground">
              {d.matches.length >= 3
                ? '#' + (1 + ranked.filter((r) => r.matches.length >= 3 && r.average > d.average).length)
                : '—'}
            </span>
            <TeamLink team={d.team} />
            <div className="flex flex-wrap gap-1">
              {d.matches.map((m) => (
                <span
                  key={m.match}
                  className={
                    m.value >= DEFENSE_SECONDS
                      ? 'rounded bg-energy/15 p-1 text-energy'
                      : 'rounded bg-muted p-1 text-muted-foreground'
                  }
                  title={m.match + ' · ' + numberText(m.value) + ' s'}
                >
                  {formatMatchShort(m.match)}
                </span>
              ))}
            </div>
            <strong className="text-right font-mono">{numberText(d.average)} s</strong>
          </div>
        ))}
      </section>
    </div>
  );
}

function Trends({ groups, eventKey }: { groups: Teams; eventKey: string }) {
  const changes = [...groups]
    .flatMap(([team, list]) => {
      const c = fuelChange(list);
      return c ? [{ team, ...c }] : [];
    })
    .sort((a, b) => b.delta - a.delta);
  const { data } = useEventEpa([...groups.keys()], eventKey);
  const ratings = [...groups]
    .flatMap(([team, list]) => {
      const points = distribution(list, 'points')?.average;
      const epa = data?.epaByTeam.get(team);
      return points == null || epa == null ? [] : [{ team, points, epa }];
    })
    .sort((a, b) => b.points - a.points);
  const max = Math.max(1, ...ratings.flatMap((r) => [r.epa, r.points]));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {videoGame(eventKey)?.fuel ? (
        <section className={videoPanel}>
          <h2 className="text-lg font-semibold">Fuel as the event went on</h2>
          <p className="text-xs text-muted-foreground">
            First vs. last half of tracked quals. At least six matches, skipping the middle one for odd counts.
          </p>
          {!changes.length && <p>No team has six measured quals yet.</p>}
          {changes.map((c) => (
            <div key={c.team} className="grid grid-cols-[3.4rem_1fr_4rem] items-center gap-2 text-xs tabular-nums">
              <TeamLink team={c.team} />
              <span>
                {numberText(c.early)} → {numberText(c.late)} · {c.n} each
              </span>
              <strong
                className={
                  'text-right ' + (c.delta >= 10 ? 'text-emerald-400' : c.delta <= -10 ? 'text-rose-400' : '')
                }
              >
                {c.delta > 0 ? '+' : ''}
                {numberText(c.delta)}
              </strong>
            </div>
          ))}
        </section>
      ) : null}
      <section className={videoPanel}>
        <h2 className="text-lg font-semibold">Video points vs. EPA</h2>
        <p className="text-xs text-muted-foreground">
          <span className="text-energy">● Average video points</span> ·{' '}
          <span className="text-sky-300">● Results-based rating (BSR or match13)</span>. Separate estimates with
          different inputs.
        </p>
        {!ratings.length && <p>No paired estimates available yet.</p>}
        {ratings.map((r) => (
          <div
            key={r.team}
            className="grid grid-cols-[3.4rem_1fr_3rem_3rem] items-center gap-2 text-xs tabular-nums"
          >
            <TeamLink team={r.team} />
            <Dots
              values={[r.epa]}
              highlight={r.points}
              min={Math.min(0, ...ratings.map((v) => v.epa))}
              max={max}
            />
            <span className="text-right text-energy">{numberText(r.points)}</span>
            <span className="text-right text-sky-300">{numberText(r.epa)}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

function Compare({ groups }: { groups: Teams }) {
  const teams = [...groups.keys()].sort((a, b) => a - b);
  const [slots, setSlots] = useState<(number | null)[]>([teams[0], null, null, teams[1] ?? null, null, null]);
  const columns = slots.flatMap((team, i) =>
    team && groups.has(team) ? [{ team, side: i < 3 ? 'red' : 'blue', rows: groups.get(team)! }] : [],
  );
  return (
    <section className={videoPanel}>
      <h2 className="text-lg font-semibold">Compare alliances</h2>
      <p className="text-xs text-muted-foreground">
        Average per measured match for each robot. Choose up to three teams on each side.
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        {['Red', 'Blue'].map((side, s) => {
          const fuel = columns
            .filter((c) => c.side === side.toLowerCase())
            .flatMap((c) => {
              const avg = distribution(c.rows, 'fuel')?.average;
              return avg == null ? [] : [avg];
            });
          return (
            <div key={side} className="grid grid-cols-3 gap-2">
              <strong className={'col-span-3 ' + (s ? 'text-blue-400' : 'text-red-400')}>{side}</strong>
              {[0, 1, 2].map((j) => {
                const i = s * 3 + j;
                return (
                  <select
                    key={i}
                    aria-label={side + ' ' + (j + 1)}
                    value={slots[i] ?? ''}
                    className={videoSelect}
                    onChange={(e) =>
                      setSlots(slots.map((v, index) => (index === i ? Number(e.target.value) || null : v)))
                    }
                  >
                    <option value="">—</option>
                    {teams.map((t) => (
                      <option key={t} value={t} disabled={slots.includes(t) && slots[i] !== t}>
                        {formatTeam(t)}
                      </option>
                    ))}
                  </select>
                );
              })}
              {fuel.length === 3 && (
                <p className="col-span-3 text-xs text-muted-foreground">
                  Sum of averages ·{' '}
                  <strong className="text-energy">{numberText(fuel.reduce((n, v) => n + v, 0))} fuel</strong>
                </p>
              )}
            </div>
          );
        })}
      </div>
      {!!columns.length && <VideoMatrix columns={columns} />}
    </section>
  );
}

export function VideoBoard({
  rows,
  eventKey,
  season = false,
  partial = false,
}: {
  rows: VideoRow[];
  eventKey: string;
  season?: boolean;
  partial?: boolean;
}) {
  const [section, setSection] = useState('matches');
  const groups = byTeam(rows);
  const tabs = sections.filter(
    (t) => (t.value !== 'trends' || !season) && (t.value !== 'field' || videoGame(eventKey)?.zone != null),
  );
  const view = tabs.some((t) => t.value === section) ? section : 'matches';
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {groups.size} robots · {new Set(rows.map((r) => r.match)).size} matches
        </p>
        {!partial && <VideoDownloads name={season ? eventKey.slice(0, 4) : eventKey} rows={rows} />}
      </div>
      <SegmentedToggle
        className="max-w-xl max-[370px]:grid max-[370px]:grid-cols-2"
        size="default"
        ariaLabel="Video analysis"
        options={tabs}
        value={view}
        onChange={setSection}
      />
      {view === 'matches' && <MatchDots groups={groups} season={season} />}
      {view === 'field' && <FieldTime groups={groups} rows={rows} />}
      {view === 'trends' &&
        (partial ? (
          <p>Finish loading the event to compare ratings.</p>
        ) : (
          <Trends groups={groups} eventKey={eventKey} />
        ))}
      {view === 'compare' && <Compare groups={groups} />}
    </div>
  );
}

export default function VideoAnalysis({ eventKey }: { eventKey: string }) {
  const result = useAutoScoutResults(eventKey);
  const index = useSeasonIndex(eventKey);
  const [season, setSeason] = useState(false);
  const other = (index.data ?? []).filter((r) => !r.match_key.startsWith(eventKey + '_'));
  const active = result.data ?? [];
  const stats = useVideoStats(season ? [...active, ...other] : active);
  return (
    <div data-testid="video-analysis" className="mx-auto max-w-6xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <Film className="size-5 text-brand" />
          Video estimates
        </h1>
        {!!active.length && !!other.length && (
          <ButtonScope season={season} setSeason={setSeason} eventKey={eventKey} />
        )}
      </div>
      <VideoNotes />
      <VideoProgress stats={stats} />
      {!active.length && (
        <p>
          {result.isError
            ? 'Could not load video results.'
            : result.isPending
              ? 'Loading…'
              : 'No Auto-Scout results at this event yet.'}
        </p>
      )}
      {!!active.length && !stats.remaining && !stats.rows.length && <p>No reliable robot tracks available yet.</p>}
      {!!stats.rows.length && (
        <VideoBoard
          key={String(season)}
          rows={stats.rows}
          eventKey={eventKey}
          season={season}
          partial={stats.remaining > 0}
        />
      )}
    </div>
  );
}

function ButtonScope({
  season,
  setSeason,
  eventKey,
}: {
  season: boolean;
  setSeason: (v: boolean) => void;
  eventKey: string;
}) {
  return (
    <select
      aria-label="Video scope"
      className={videoSelect}
      value={season ? 'season' : 'event'}
      onChange={(e) => setSeason(e.target.value === 'season')}
    >
      <option value="event">{eventKey}</option>
      <option value="season">{eventKey.slice(0, 4)} season</option>
    </select>
  );
}
