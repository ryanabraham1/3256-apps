// Video estimates only. Times are seconds since AUTO began. Never fill between runs
// when measuring motion, and never count the break before teleop as playing time.
import type { AutoScoutResultRow } from './autoScoutClient';
import { toTeamMatch } from './autoScoutStats';
import { toSamples, type MatchPaths, type Sample, type Trace } from './robotPaths';
import { compareMatchKeys, isQualMatchKey } from '@/lib/formatMatch';
import { csvRow } from './exportDash';

const FT = 0.3048;
const MIN_SEEN = 0.3;
const MIN_DEFENSE = 0.6;
export const DEFENSE_SECONDS = 10;

// REBUILT manual §5. Bumps belong to the middle for time budgets. Close defense
// starts at the outside edge of neutral, including the bump/trench band.
export function videoGame(key: string) {
  if (key.startsWith('2026')) return { fuel: true, zone: 158.6 * 0.0254, defense: (182.11 + 47 / 2) * 0.0254 };
  if (key.startsWith('2025')) return { fuel: false, zone: null, defense: null };
  return null;
}

export const measures = {
  fuel: 'Fuel',
  auto: 'Auto fuel',
  teleop: 'Teleop fuel',
  fed: 'Fuel passed',
  attempts: 'Shots taken',
  points: 'Points',
  defense: 'Time defending',
  defended: 'Time being defended',
  own: 'Time in own zone',
  neutral: 'Time in middle',
  opponent: 'Time in opponent zone',
  seen: 'Seen · %',
};
export type Measure = keyof typeof measures;
export const keys = Object.keys(measures) as Measure[];
export const tableKeys: Measure[] = keys.filter(k => !['own','neutral','opponent','seen'].includes(k));
export type VideoRow = { team: number; match: string; alliance: string } & Partial<Record<Measure, number>>;

export function startGroup(trace: Trace) {
  // In the team's blue-side view y=0 is the driver's right, on either alliance.
  const start = trace.runs
    .flat()
    .filter((s) => Math.abs(s.t) <= 0.6)
    .sort((a, b) => Math.abs(a.t) - Math.abs(b.t))[0];
  if (!start || start.x < trace.timing.field[0] / 2) return 'Start unseen';
  const y = start.y / trace.timing.field[1];
  return y < 1 / 3 ? 'Right' : y > 2 / 3 ? 'Left' : 'Center';
}

export function enoughCoverage(trace: Pick<Trace,'timing'|'runs'>, period: 'auto' | 'teleop' | 'full') {
  const { auto_s, teleop_s, end_s, hz } = trace.timing;
  const expected = (period==='auto'?0:end_s-teleop_s)+(period==='teleop'?0:auto_s);
  const seen=trace.runs.flat().filter(s=>
    (period!=='teleop' && s.t>=0 && s.t<auto_s) ||
    (period!=='auto' && s.t>=teleop_s && s.t<end_s)
  ).length;
  return expected>0 && seen >= MIN_SEEN * expected * hz;
}

export function groupAutos(traces: Trace[]) {
  const groups = new Map<string, Trace[]>();
  for (const t of traces) {
    if (!enoughCoverage(t, 'auto')) continue;
    const group = startGroup(t);
    groups.set(group, [...(groups.get(group) ?? []), t]);
  }
  const ranked = [...groups].filter(([name]) => name !== 'Start unseen').sort((a, b) => b[1].length - a[1].length);
  const known = ranked.reduce((n, [, items]) => n + items.length, 0);
  const usual = known >= 2 && ranked[0][1].length > known / 2 ? ranked[0][0] : null;
  return { groups, usual, known };
}

const gap = (a: Sample, b: Sample) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (n: number) => Math.round(n * 100) / 100;

/** Drop an impossible step without connecting across the resulting gap. */
export function observedRuns(paths: MatchPaths, id: string, fromBlue = false) {
  const clean: Sample[][] = [];
  for (const run of toSamples(paths.robots[id], paths, fromBlue)) {
    let current: Sample[] = [];
    for (const sample of run) {
      const prev = current[current.length - 1];
      if (prev && gap(prev,sample) * paths.hz > 6.5) {
        current = [];
        continue;
      }
      if (!current.length) clean.push(current);
      current.push(sample);
    }
  }
  return clean;
}

// Mark the union of windows whose bounding box fits inside one foot.
// Windows never cross a missing sample, even when the two ends coincide.
function still(run: Sample[], size: number) {
  const marks = new Set<number>();
  for (let i = 0; i <= run.length - size; i++) {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let j = i; j < i + size; j++) {
      const { x, y } = run[j];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      if (Math.hypot(x1 - x0, y1 - y0) > FT) break;
      if (j === i + size - 1) for (let k = i; k <= j; k++) marks.add(k);
    }
  }
  return marks;
}

function track(paths: MatchPaths, id: string, row: VideoRow, game: NonNullable<ReturnType<typeof videoGame>>) {
  const {
    hz,
    field: [length],
    auto_s,
    teleop_s,
    end_s,
  } = paths;
  const runs = observedRuns(paths, id);
  const tele = new Map<number, Sample>();
  const parked = new Set<number>();
  const fromWall = (s: Sample) => (row.alliance === 'red' ? s.x : length - s.x);
  const tick = (s: Sample) => Math.round(s.t * hz);
  let own = 0, opponent = 0, count = 0;
  let autoCount = 0;
  for (const stretch of runs) {
    const auto = stretch.filter((s) => s.t >= 0 && s.t < auto_s);
    const driver = stretch.filter((s) => s.t >= teleop_s && s.t < end_s);
    autoCount += auto.length;
    for (const s of driver) tele.set(tick(s), s);
    for (const i of still(driver, Math.ceil(15 * hz))) parked.add(tick(driver[i]));
    for (const run of [auto, driver]) {
      count += run.length;
      for (const s of run) {
        const x = fromWall(s);
        if (game.zone != null && x <= game.zone) own++;
        if (game.zone != null && x >= length - game.zone) opponent++;
      }
    }
  }
  const expected = (auto_s + end_s - teleop_s) * hz;
  if (!expected || count < MIN_SEEN * expected) return null;
  row.seen = Math.min(100, round((100 * count) / expected));
  if (autoCount < MIN_SEEN * auto_s * hz) delete row.auto;
  if (tele.size < MIN_SEEN * (end_s - teleop_s) * hz) delete row.teleop;
  if (game.zone != null) {
    row.own = round(own / hz);
    row.opponent = round(opponent / hz);
    row.neutral = round((count - own - opponent) / hz);
  }
  return { row, tele, parked, fromWall, played: new Set<number>(), faced: new Set<number>() };
}

export function videoRows(result: AutoScoutResultRow, paths?: MatchPaths | null): VideoRow[] {
  const game = videoGame(result.match_key);
  if (!game || !paths || !(paths.hz > 0 && paths.end_s > paths.teleop_s)) return [];
  const tracks = Object.entries(result.teams ?? {}).flatMap(([id, team]) => {
    const m = toTeamMatch(result, team);
    const robot = paths.robots?.['frc' + id];
    if (!robot || m.lowConfidence || !m.alliance || robot.alliance !== m.alliance) return [];
    const row: VideoRow = { team: Number(id), alliance: m.alliance, match: result.match_key };
    row.points = m.points ?? undefined;
    if (game.fuel) {
      row.fuel = m.fuel ?? undefined;
      row.auto = m.fuelAuto ?? undefined;
      row.teleop = m.fuelTeleop ?? undefined;
      row.fed = m.fed ?? undefined;
      // An incomplete count of attempts can be smaller than the estimated makes.
      if (
        typeof team.fuel_shot === 'number' &&
        Number.isFinite(team.fuel_shot) &&
        team.fuel_shot >= (m.fuel ?? 0)
      ) {
        row.attempts = team.fuel_shot;
      }
    }
    const t = track(paths, 'frc' + id, row, game);
    return t ? [t] : [];
  });
  const edge = game.defense;
  if (edge != null) {
    const min = MIN_DEFENSE * (paths.end_s - paths.teleop_s) * paths.hz;
    const eligible = tracks.filter((t) => t.tele.size >= min);
    for (const a of eligible) {
      const opponents = eligible.filter((b) => b.row.alliance !== a.row.alliance);
      if (!opponents.length) continue;
      const overlap = new Set<number>();
      for (const [i, p] of a.tele) {
        for (const b of opponents) {
          const q = b.tele.get(i);
          if (!q) continue;
          overlap.add(i);
          if (a.parked.has(i) || gap(p, q) > 5 * FT) continue;
          if (b.fromWall(p) < edge && b.fromWall(q) < edge) {
            a.played.add(i);
            b.faced.add(i);
          }
        }
      }
      if (overlap.size >= min) a.row.defense = 0;
    }
    for (const t of eligible) {
      if (t.row.defense == null) continue;
      t.row.defense = round(t.played.size / paths.hz);
      t.row.defended = round(t.faced.size / paths.hz);
    }
  }
  return tracks.map((t) => t.row);
}

export function byTeam(rows: VideoRow[]) {
  const groups = new Map<number, VideoRow[]>();
  for (const row of rows) {
    if (!groups.has(row.team)) groups.set(row.team, []);
    groups.get(row.team)!.push(row);
  }
  for (const list of groups.values()) list.sort((a, b) => compareMatchKeys(a.match, b.match));
  return groups;
}

export function distribution(rows: VideoRow[], key: Measure) {
  const matches = rows.flatMap((row) => (row[key] == null ? [] : [{ match: row.match, value: row[key] }]));
  if (!matches.length) return null;
  const values = matches.map((m) => m.value).sort((a, b) => a - b);
  const quantile = (p: number) => {
    const i = (values.length - 1) * p,
      left = Math.floor(i);
    return values[left] + (values[Math.ceil(i)] - values[left]) * (i - left);
  };
  const average = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    matches,
    average,
    median: quantile(0.5),
    low: values[0],
    high: values[values.length - 1],
    lower: quantile(0.25),
    upper: quantile(0.75),
  };
}

export function changeInQuals(rows: VideoRow[], key: Measure) {
  const quals = rows
    .filter((m) => isQualMatchKey(m.match) && m[key] != null)
    .sort((a, b) => compareMatchKeys(a.match, b.match));
  if (quals.length < 6) return null;
  const n = Math.floor(quals.length / 2);
  const early = distribution(quals.slice(0, n), key)!.average;
  const late = distribution(quals.slice(-n), key)!.average;
  return { early, late, delta: late - early, n };
}

export const chartKeys: Measure[] = keys.filter(k=>k!=='seen');
export const orders = { average:'Average', median:'Median', high:'Best', spread:'Most consistent', change:'Most improved' };
export type Order = keyof typeof orders;

export function rankVideo(groups: ReturnType<typeof byTeam>, key: Measure, order: Order) {
  const ranked = [...groups].flatMap(([team,list])=>{
    const d=distribution(list,key);
    if (!d) return [];
    const change=changeInQuals(list,key);
    const spread=d.upper-d.lower;
    if (order==='change' && !change || order==='spread' && d.matches.length<3) return [];
    const value=order==='change' ? change!.delta : order==='spread' ? spread : d[order];
    return [{team,...d,change,spread,value}];
  });
  return ranked.sort((a,b)=>(order==='spread' ? a.value-b.value : b.value-a.value) || b.average-a.average || a.team-b.team);
}

export function videoCsv(rows: VideoRow[]) {
  return [
    csvRow(['match', 'team', 'alliance', ...keys.map((k) => measures[k])]),
    ...rows.map((row) => csvRow([row.match, row.team, row.alliance, ...keys.map((k) => row[k])])),
  ].join('\r\n');
}

type Launch = { kind?: string; t?: number; team?: number | string; robot_xy?: number[] };
export interface Release {
  team: number;
  time: number;
  x: number;
  y: number;
  fed: boolean;
}

/** Robot positions at release, never a claim about a landing or a score. */
export function releases(events: Launch[], start: number, paths: MatchPaths, rows: VideoRow[]): Release[] {
  const allowed = new Set(rows.map((r) => r.team));
  const [length, width] = paths.field;
  return events
    .flatMap((e) => {
      const team = Number(String(e?.team).replace(/^frc/, ''));
      if (!allowed.has(team) || typeof e.t !== 'number' || !Array.isArray(e.robot_xy)) return [];
      const [x, y] = e.robot_xy;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > length || y > width) return [];
      const time = round(e.t - start);
      if (!(time >= 0 && time < paths.end_s) || (time >= paths.auto_s && time < paths.teleop_s)) return [];
      const fed = e.kind === 'feed_flight' || e.kind === 'feed';
      if (!fed && e.kind !== 'shot' && e.kind !== 'shot_inactive') return [];
      return [{ team, time, x: length - x, y, fed }];
    })
    .sort((a, b) => a.time - b.time);
}
