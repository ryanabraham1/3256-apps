import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { TeamLink } from '@/components/ui/TeamLink';
import { cn } from '@/lib/utils';
import { formatMatchKeyRaw, formatMatchShort } from '@/lib/formatMatch';
import {
  byTeam,
  distribution,
  changeInQuals,
  tableKeys,
  measures,
  type Measure,
  type VideoRow,
} from './videoStats';
import { useVideoStats } from './useVideoStats';
import type { AutoScoutResultRow } from './autoScoutClient';

export const numberText = (value?: number | null) => value==null?'—':String(Number(value.toFixed(1)));
export function measureText(value: number | null | undefined,key: Measure,single=false) {
  if (value==null) return '—';
  if (['own','neutral','opponent','defense','defended'].includes(key)) return Math.round(value)+' s';
  return single ? String(Math.round(value)):numberText(value);
}
export const videoSelect = 'min-h-11 min-w-0 rounded-lg border border-border bg-background px-2 text-sm';
export function VideoNotes() {
  return <details className="text-xs leading-relaxed text-muted-foreground">
    <summary className="cursor-pointer py-2 font-medium text-foreground">How to read video estimates</summary>
    <p>Robots with uncertain IDs or less than 30% of play on camera are left out. A dash means unknown. Negative fuel counts are discarded. Fuel passed counts pieces. Shots include misses and are hidden when fewer are detected than credited fuel.</p>
    <p>Times are observed seconds. Middle includes the bumps and trenches. Time defending counts teleop within five feet of an opponent when both are past neutral on their side. Time being defended counts those seconds for the other robot. We need 60% shared coverage and exclude defenders stopped within one foot for 15 seconds. Scout ratings stay separate.</p>
    <p>The shaded band spans the 25th to 75th percentiles. Improvement uses equal halves of at least six measured qualification matches, skipping an odd middle match.</p>
  </details>;
}

export function VideoProgress({ stats }: { stats: ReturnType<typeof useVideoStats> }) {
  if (!stats.remaining) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {stats.failed ? 'Some matches are unavailable.' : 'Reading video estimates…'} {stats.remaining} remaining.{' '}
      {stats.failed && <Button size="sm" variant="outline" onClick={stats.retry}>Retry</Button>}
    </p>
  );
}

export function MatchMeasures({rows}:{rows:VideoRow[]}) {
  const ordered=[...rows].sort((a,b)=>b.alliance.localeCompare(a.alliance));
  return <div className="mt-5 space-y-2">
    <h3 className="font-semibold">Robots in this match</h3>
    <p className="text-xs text-muted-foreground">Compare scoring and defense from video.
      {rows.length>=4 && <span className="sm:hidden"> Swipe to see all {rows.length} robots →</span>}
    </p>
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-right text-xs tabular-nums sm:text-sm">
        <thead><tr><th className="sticky left-0 bg-card py-2 text-left">Measure</th>
          {ordered.map(r=><th key={r.team} className={cn('border-b-2 px-2 py-2',r.alliance==='red'?'border-red-400':'border-blue-400')}>
            <TeamLink team={r.team}/>
          </th>)}
        </tr></thead>
        <tbody>{tableKeys.map(key=>ordered.some(r=>r[key]!=null) && <tr key={key} className="border-b border-border/60">
          <th className="sticky left-0 min-w-28 bg-card py-2 pr-3 text-left font-normal text-muted-foreground">{measures[key]}</th>
          {ordered.map(r=><td className="whitespace-nowrap px-2 font-mono" key={r.team}>{measureText(r[key],key,true)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <VideoNotes />
  </div>;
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

function ZoneShare({rows}:{rows:VideoRow[]}) {
  const own=rows.reduce((n,r)=>n+(r.own??0),0);
  const middle=rows.reduce((n,r)=>n+(r.neutral??0),0);
  const opponent=rows.reduce((n,r)=>n+(r.opponent??0),0);
  const total=own+middle+opponent;
  if (!total) return null;
  const zones=[
    {label:'Own',time:own,color:'bg-sky-400'},
    {label:'Middle',time:middle,color:'bg-zinc-500'},
    {label:'Opponent',time:opponent,color:'bg-rose-400'},
  ];
  return <div className="space-y-2 pt-3">
    <h4 className="font-medium">Time in each zone</h4>
    <div className="flex h-3 overflow-hidden rounded">{zones.map(z=>
      <span key={z.label} className={z.color} style={{width:100*z.time/total+'%'}}/>)}</div>
    <div className="flex flex-wrap justify-between gap-2 text-xs">
      {zones.map(z=><span key={z.label} className="flex items-center gap-1">
        <i className={cn('size-2 rounded-full',z.color)}/>{z.label} <strong>{Math.round(100*z.time/total)}%</strong>
      </span>)}
    </div>
  </div>;
}

export function TeamNumbers({team, rows, complete}:{team:number; rows:VideoRow[]; complete:boolean}) {
  const groups=byTeam(rows);
  const own=groups.get(team);
  if (!own) return complete?<p>No reliable measurements for this robot.</p>:null;
  const change=changeInQuals(own,'fuel');
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">
      <span className="text-sky-300">● Match</span> · <span className="text-energy">● Average</span> · shaded middle 50%. Tap a row for matches.
    </p>
    <div className="flex items-center justify-between text-xs text-muted-foreground"><span>Measure</span><span>Average · Event rank</span></div>
    {tableKeys.map(k=>{
      const stat=distribution(own,k);
      if(!stat) return null;
      const averages=[...groups.values()].flatMap(list=>{
        const d=distribution(list,k);
        return d?[d.average]:[];
      });
      return <details key={k} className="border-t border-border">
        <summary className="grid min-h-11 cursor-pointer grid-cols-[6.4rem_1fr_3rem_3.5rem] items-center gap-1 text-xs sm:grid-cols-[11rem_1fr_5rem_5rem] sm:text-sm">
          <span>{measures[k]}</span>
          <Dots values={stat.matches.map(m=>m.value)} max={stat.high} highlight={stat.average} band={[stat.lower,stat.upper]}/>
          <strong className="text-right font-mono text-energy">{measureText(stat.average,k)}</strong>
          <span className="text-right tabular-nums">{complete?'#'+(1+averages.filter(n=>n>stat.average).length)+'/'+averages.length:'—'}</span>
        </summary>
        <div className="flex flex-wrap gap-2 py-2">
          {stat.matches.map(m=><Link key={m.match} to={'/analysis?tab=match&match='+encodeURIComponent(m.match)}
            className="rounded-md bg-muted px-2 py-2 text-xs" title={formatMatchKeyRaw(m.match)}>
            {formatMatchShort(m.match)} · {measureText(m.value,k,true)}
          </Link>)}
        </div>
      </details>;
    })}
    <ZoneShare rows={own}/>
    {complete && change && <p className="pt-2">
      Fuel per match · first {change.n} quals <strong>{numberText(change.early)}</strong> → last {change.n} <strong>{numberText(change.late)}</strong>
      {' '}({change.delta>0?'+':''}{numberText(change.delta)})
    </p>}
    <VideoNotes/>
  </div>;
}

export function TeamVideo({team,results}:{team:number;results:AutoScoutResultRow[]}) {
  // Don't read the event for an offscreen section. Fetch this team's matches first.
  const ref=useRef<HTMLDivElement>(null);
  const [near,setNear]=useState(typeof IntersectionObserver==='undefined');
  useEffect(()=>{
    if(near || !ref.current) return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)) setNear(true);
    },{rootMargin:'400px'});
    observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[near]);
  const stats=useVideoStats(near?[...results].sort((a,b)=>Number(!!b.teams?.[team])-Number(!!a.teams?.[team])):[]);
  return <div className="mt-5 space-y-3 text-sm" ref={ref}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Match by match</h3>
      <Link className="text-brand" to="/analysis?tab=ranking&mode=matches">All teams in Ranking →</Link>
    </div>
    <VideoProgress stats={stats}/>
    {near && <TeamNumbers rows={stats.rows} team={team} complete={!stats.remaining}/>}
  </div>;
}

