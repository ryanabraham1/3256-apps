import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { TeamLink } from '@/components/ui/TeamLink';
import { formatTeam } from '@/lib/teamKey';
import { formatMatchKeyRaw } from '@/lib/formatMatch';
import type { useAutoScoutResults } from './autoScoutClient';
import { downloadText } from './exportDash';
import { useSeasonIndex, useVideoStats } from './useVideoStats';
import { byTeam, chartKeys, measures, orders, rankVideo, videoCsv, type Measure, type Order, type VideoRow } from './videoStats';
import { Dots, measureText, numberText, VideoNotes, VideoProgress, videoSelect } from './VideoMeasures';

type Ratings = Map<number,number|null> | undefined;
type Props = {eventKey:string;result:ReturnType<typeof useAutoScoutResults>;epa:Ratings};

export function MatchRankings({eventKey,result,epa}:Props) {
  const index=useSeasonIndex(eventKey);
  const [season,setSeason]=useState(false);
  const other=(index.data??[]).filter(r=>!r.match_key.startsWith(eventKey+'_'));
  const active=result.data??[];
  const stats=useVideoStats(season?[...active,...other]:active);
  return <section className="min-w-0 space-y-3 sm:rounded-xl sm:border sm:border-border sm:bg-card sm:p-5" data-testid="match-rankings">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-medium sm:text-lg">How each robot did in every match</h2>
      <div className="flex flex-wrap items-center gap-2">
        {active.length>0 && other.length>0 && <select className={videoSelect} aria-label="Ranking scope" value={season?'season':'event'} onChange={e=>setSeason(e.target.value==='season')}>
          <option value="event">{eventKey}</option><option value="season">{eventKey.slice(0,4)} season</option>
        </select>}
        {stats.rows.length>0 && !stats.remaining && <Button size="sm" variant="outline" onClick={()=>downloadText((season?eventKey.slice(0,4):eventKey)+'-video.csv','text/csv',videoCsv(stats.rows))}>Download CSV</Button>}
      </div>
    </div>
    <VideoProgress stats={stats}/>
    {!active.length && <p>{result.isError?'Could not load video results.':result.isPending?'Loading…':'No video estimates for this event yet.'}</p>}
    {active.length>0 && !stats.remaining && !stats.rows.length && <p>No reliable robot tracks available yet.</p>}
    {stats.rows.length>0 && <RankingChart key={String(season)} rows={stats.rows} season={season} epa={epa}/>}
    <VideoNotes/>
  </section>;
}

export function RankingChart({rows,season,epa}:{rows:VideoRow[];season:boolean;epa:Ratings}) {
  const [choice,setChoice]=useState<Measure>('fuel');
  const [order,setOrder]=useState<Order>('average');
  const groups=byTeam(rows);
  const available=chartKeys.filter(k=>rows.some(r=>r[k]!=null));
  const key=available.includes(choice)?choice:available[0];
  if(!key) return <p>No measured values yet.</p>;
  const stats=rankVideo(groups,key,order);
  const max=Math.max(1,...stats.map(s=>s.high));
  const showEpa=!season && key==='points' && stats.some(s=>epa?.get(s.team)!=null);
  const fmt=(v:number)=>measureText(v,key);
  const resultLabel=order==='spread'?'Spread':order==='change'?'Change':orders[order];
  return <>
    <div className="grid grid-cols-2 gap-2 sm:max-w-xl">
      <select className={videoSelect} aria-label="Video measure" value={key} onChange={e=>setChoice(e.target.value as Measure)}>
        {available.map(k=><option key={k} value={k}>{measures[k]}</option>)}
      </select>
      <select className={videoSelect} aria-label="Order teams by" value={order} onChange={e=>setOrder(e.target.value as Order)}>
        {Object.entries(orders).filter(([k])=>!season||k!=='change').map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select>
    </div>
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>Video estimates · <span className="text-sky-300">● Match</span> · <span className="text-energy">● Average</span> · shaded middle 50%</p>
      <p>Tap the chart for matches or a team number for its heatmap and autos.</p>
      {order==='spread' && <p>Smallest gap between the ends of the shaded band first. At least three matches.</p>}
      {order==='change' && <p>Largest increase from the first half to the last half of tracked quals. At least six quals.</p>}
      {showEpa && <p>EPA (from match scores) is shown separately from video points.</p>}
    </div>
    {!stats.length?<p>No teams have enough matches for this sort yet.</p>: <div className="text-xs sm:text-sm">
      <div className="flex items-center justify-between py-2 text-muted-foreground"><span>Team</span><span>0 – {fmt(max)}</span>
        <span>{resultLabel}{showEpa?' / EPA':''}</span></div>
      {stats.map((s,i)=><div key={s.team} className="grid grid-cols-[4.7rem_minmax(0,1fr)] items-start gap-2 border-t border-border sm:grid-cols-[6rem_minmax(0,1fr)]">
        <div className="flex h-11 items-center gap-2 font-mono"><span className="w-5 text-right text-muted-foreground">{i+1}</span>
          <TeamLink team={s.team} className="font-semibold" />
        </div>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center gap-2" aria-label={'Matches for '+formatTeam(s.team)}>
            <span className="min-w-0 flex-1"><Dots values={s.matches.map(m=>m.value)} max={max} highlight={s.average} band={[s.lower,s.upper]}/></span>
            <strong className="w-12 text-right font-mono">{order==='change'&&s.value>0?'+':''}{fmt(s.value)}</strong>
            {showEpa && <span className="w-10 text-right font-mono text-muted-foreground">{numberText(epa?.get(s.team))}</span>}
          </summary>
          <p className="text-muted-foreground">Average {fmt(s.average)} · Middle half {fmt(s.lower)} – {fmt(s.upper)}</p>
          {order==='change'&&s.change && <p>First {s.change.n} quals {fmt(s.change.early)} → last {s.change.n} quals {fmt(s.change.late)}</p>}
          <div className="flex flex-wrap gap-2 py-2">
            {s.matches.map(m=>{
              const label=formatMatchKeyRaw(m.match)+' · '+fmt(m.value);
              return season?<span key={m.match} className="rounded bg-muted p-2">{m.match.split('_')[0]} {label}</span>:
              <Link key={m.match} className="rounded bg-muted p-2 text-brand" to={'/analysis?tab=match&match='+encodeURIComponent(m.match)}>{label}</Link>;
            })}
          </div>
        </details>
      </div>)}
    </div>}
  </>;
}
