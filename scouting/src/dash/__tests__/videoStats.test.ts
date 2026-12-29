import { describe, expect, it } from 'vitest';
import {
  byTeam,
  distribution,
  changeInQuals,
  rankVideo,
  groupAutos,
  releases,
  startGroup,
  videoCsv,
  videoRows,
  type VideoRow,
} from '../videoStats';
import { teamTraces, type MatchPaths, type WireRobot } from '../robotPaths';
import type { AutoScoutResultRow } from '../autoScoutClient';

const timing = { hz: 5, field: [16, 8] as [number, number], auto_s: 5, teleop_s: 8, end_s: 28 };
const result: AutoScoutResultRow = {
  match_key: '2026test_qm1',
  imported_at: '',
  job_id: null,
  identity_conf: { red0: 0.9 },
  teams: {
    1: { alliance: 'red', station: 1, fuel_scored: 30, fuel_scored_auto: 5 },
    2: { alliance: 'blue', station: 1 },
    3: { alliance: 'blue', station: 2 },
  },
};
function robot(alliance: string, x: number, y = 1, moving = false): WireRobot {
  return { alliance, runs: [[0, Array.from({ length: 140 }, (_, i) => [x, y + (moving ? i * 2 : 0)]).flat()]] };
}
function paths(x: number, moving = true): MatchPaths {
  return {
    ...timing,
    robots: {
      frc1: robot('red', x, 100, moving),
      frc2: robot('blue', x + 80, 100, true),
      frc3: robot('blue', x + 100, 100, true),
    },
  };
}

describe('observed paths', () => {
  it('projects timed releases for eligible robots in playing time', () => {
    const p = paths(200);
    const rows = videoRows(result, p).slice(0, 1);
    const shot = { team: 1, kind: 'shot', t: 16, robot_xy: [2, 1] };
    expect(
      releases(
        [shot, { ...shot, t: 11, kind: 'feed_flight' }, { ...shot, t: 12, team: 2 }, { ...shot, t: 14 }],
        10,
        p,
        rows,
      ),
    ).toEqual([
      { team: 1, time: 1, x: 14, y: 1, fed: true },
      { team: 1, time: 4, x: 14, y: 1, fed: false },
    ]);
  });
  it('counts both alliances from their own wall, excluding the break and neutral contact', () => {
    const [a, b] = videoRows(result, paths(200));
    expect(a).toMatchObject({ opponent: 25, own: 0, neutral: 0, seen: 100 });
    expect(b).toMatchObject({ own: 25, opponent: 0 });
    expect(videoRows(result, paths(730))[0]).toMatchObject({ neutral: 25, defense: 0, defended: 0 });
    expect(videoRows(result, paths(1250))[0]).toMatchObject({ own: 25, defended: 20 });
  });
  it('counts a pair only once per tick, excluding stationary defenders', () => {
    const [a, b, c] = videoRows(result, paths(200));
    expect([a.defense, b.defended, c.defended]).toEqual([20, 20, 20]);
    expect(videoRows(result, paths(200, false))[0]).toMatchObject({ defense: 0 });
  });
  it('never bridges a jump or uses partial evidence as zero defense', () => {
    const p = paths(200);
    p.robots.frc1.runs = [
      [40, Array(25).fill([200, 100]).flat()],
      [110, Array(25).fill([1300, 100]).flat()],
    ];
    const [a, b] = videoRows(result, p);
    expect(a.seen).toBe(40);
    expect(a.auto).toBeUndefined();
    expect(a.defense).toBeUndefined();
    expect(b.defended).toBeUndefined();
  });
  it('withholds sparse tracks, guessed identities and year-specific measures', () => {
    const p = paths(200);
    p.robots.frc2.runs = [[0, [1, 1, 1, 1]]];
    expect(videoRows({ ...result, identity_conf: { red0: 0.59 } }, p).map((r) => r.team)).toEqual([3]);
    const [r] = videoRows({ ...result, match_key: '2025test_qm2' }, p);
    expect(r.seen).toBe(100);
    expect([r.fuel, r.own, r.defense]).toEqual([undefined, undefined, undefined]);
    expect(videoRows(result, null)).toEqual([]);
  });
  it('groups by the driver view, ignoring late first sightings and tied starts', () => {
    const traces = teamTraces(
      [robot('blue', 350, 100), robot('red', 1250, 700), robot('blue', 300, 700), robot('red', 1250, 400)].map(
        (robot, i) => ({ match_key: 'qm' + i, timing, robot }),
      ),
      (s) => s,
    );
    expect(traces.map(startGroup)).toEqual(['Right', 'Right', 'Left', 'Center']);
    expect(groupAutos(traces).usual).toBeNull();
    expect(groupAutos(traces.slice(0, 3)).usual).toBe('Right');
    traces[0].runs[0] = traces[0].runs[0].slice(8);
    expect(startGroup(traces[0])).toBe('Start unseen');
  });
});

it('keeps missing values out of bands, skips the middle qual, excludes playoffs from changes', () => {
  const rows: VideoRow[] = [10, 9, 8, 4, 3, 2, 1].map((i) => ({
    team: 1,
    match: 'test_qm' + i,
    alliance: 'blue',
    fuel: i,
  }));
  expect(changeInQuals(rows.slice(1, 6),'fuel')).toBeNull();
  rows.push({ ...rows[0], match: 'test_f1m1', fuel: 120 });
  expect(changeInQuals(rows,'fuel')).toEqual({ early: 2, late: 9, delta: 7, n: 3 });
  const sorted = byTeam(rows).get(1)!;
  expect(distribution(sorted.slice(0, 4), 'fuel')).toMatchObject({
    lower: 1.75,
    upper: 3.25,
    average: 2.5,
    low: 1,
    high: 4,
  });
  expect(distribution(rows, 'auto')).toBeNull();
  expect(videoCsv(sorted)).toContain('test_qm1,1,blue,1,,');
});

it('sorts teams by average, spread and improvement, leaving out teams with too few matches', () => {
  const row = (team: number, n: number, fuel: number) => ({ team, match: 'test_qm' + n, alliance: 'red', fuel });
  const groups = byTeam([
    ...[10, 10, 10, 20, 20, 20].map((f, i) => row(1, i + 1, f)), // improves
    ...[30, 31, 30, 31, 30, 31].map((f, i) => row(2, i + 1, f)), // steady and best
    ...[90, 0].map((f, i) => row(3, i + 1, f)), // two matches only
  ]);
  const order = (o: 'average' | 'high' | 'spread' | 'change') => rankVideo(groups, 'fuel', o).map((r) => r.team);
  expect(order('average')).toEqual([3, 2, 1]);
  expect(order('high')).toEqual([3, 2, 1]);
  expect(order('spread')).toEqual([2, 1]);
  expect(order('change')).toEqual([1, 2]);
});
