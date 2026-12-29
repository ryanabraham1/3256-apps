// src/dash/RobotPathCards.tsx — the robot path viewer on the Match page (all six robots) and the
// Team page (one robot, every match). Both render nothing until Auto-Scout has paths to show.
import { useCallback, useMemo, type ReactNode } from 'react';
import { Route } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMatchKeyRaw } from '@/lib/formatMatch';
import { cn } from '@/lib/utils';
import { useAutoScoutResults, type AutoScoutResultRow } from '@/dash/autoScoutClient';
import { toTeamMatch } from '@/dash/autoScoutStats';
import { Field, PathLayer, RobotPathViewer } from '@/dash/RobotPathViewer';
import { groupAutos, videoGame, videoRows } from './videoStats';
import { MatchMeasures, TeamVideo } from './VideoMeasures';
import { AutoScoutTeamCard } from './AutoScoutCards';
import { VideoReleases } from './VideoReleases';
import { matchTraces, teamTraces, useMatchPaths, useTeamPaths } from '@/dash/robotPaths';

const CARD = 'border-0 bg-transparent shadow-none sm:border sm:border-zinc-800 sm:bg-zinc-950';

function Shell({
  note,
  className,
  testid,
  children,
}: {
  note: string;
  className?: string;
  testid: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn(CARD, className)} data-testid={testid}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-0 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-zinc-100">
          <Route className="size-5 text-brand" />
          Robot paths
        </CardTitle>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{note}</span>
      </CardHeader>
      <CardContent className="px-0 sm:px-6">{children}</CardContent>
    </Card>
  );
}

const has2026Field = (eventKey: string) => videoGame(eventKey)?.fuel === true;

export function MatchPathsCard({
  eventKey,
  matchKey,
  auto,
}: {
  eventKey: string;
  matchKey: string;
  auto?: boolean;
}) {
  const { data: results } = useAutoScoutResults(eventKey);
  const match = results?.find((r) => r.match_key === matchKey);
  const showAuto = useCallback(
    (node: HTMLDivElement | null) => {
      if (auto && node) node.scrollIntoView?.({ block: 'center' });
    },
    [auto],
  );
  const { data: paths } = useMatchPaths(matchKey, match?.imported_at);
  const rows = useMemo(() => (match ? videoRows(match, paths) : []), [match, paths]);
  const traces = useMemo(
    () =>
      paths && match
        ? matchTraces(paths).filter((t) => {
            const team = match.teams?.[t.label];
            return team && !toTeamMatch(match, team).lowConfidence;
          })
        : [],
    [match, paths],
  );
  if (!traces.length) return null;
  return (
    <Shell note="Video estimate" className="sm:border-border sm:bg-card" testid="match-paths">
      <div ref={showAuto}>
        <RobotPathViewer
          key={matchKey}
          traces={traces}
          picture={has2026Field(eventKey)}
          initialPeriod={auto ? 'auto' : 'full'}
        />
      </div>
      {paths && match && rows.length > 0 && (
        <>
          <MatchMeasures rows={rows} />
          {has2026Field(eventKey) && (
            <VideoReleases key={matchKey} rows={rows} paths={paths} version={match.imported_at} />
          )}
        </>
      )}
    </Shell>
  );
}

export function TeamPathsCard({ eventKey, teamNumber }: { eventKey: string | null; teamNumber: number }) {
  const { data: results } = useAutoScoutResults(eventKey);
  const played = results?.filter((r) => r.teams?.[teamNumber]);
  if (!eventKey || !played?.length) return null;
  return (
    <TeamPaths
      key={eventKey + ':' + teamNumber}
      eventKey={eventKey}
      teamNumber={teamNumber}
      results={played}
      event={results ?? []}
    />
  );
}

function TeamPaths({
  eventKey,
  teamNumber,
  results,
  event,
}: {
  eventKey: string;
  teamNumber: number;
  results: AutoScoutResultRow[];
  event: AutoScoutResultRow[];
}) {
  const { data: rows } = useTeamPaths(eventKey, teamNumber);
  // A guessed identity may be another robot's driving.
  const trusted = results
    .filter((r) => !toTeamMatch(r, r.teams[teamNumber]).lowConfidence)
    .map((r) => r.match_key)
    .join();
  const traces = useMemo(
    () =>
      teamTraces(
        (rows ?? []).filter((r) => trusted.split(',').includes(r.match_key)),
        formatMatchKeyRaw,
      ),
    [rows, trusted],
  );
  if (!traces.length) return rows ? <AutoScoutTeamCard eventKey={eventKey} teamNumber={teamNumber} /> : null;
  const { groups, usual, known } = groupAutos(traces);
  return (
    <Shell note="Video estimates · own wall on the right" testid="team-paths">
      <p className="mb-3 text-sm text-muted-foreground">See where this robot spent time and how it started each match.</p>
      <RobotPathViewer
        key={`${eventKey}-${teamNumber}`}
        traces={traces}
        picture={has2026Field(eventKey)}
        teamView
        initialView="heatmap"
        initialPeriod="full"
      />
      {groups.size > 0 && (
        <div className="my-5 space-y-4 text-sm">
          <h3 className="font-semibold">Autos by start · video estimates</h3>
          <p className="text-xs text-muted-foreground">
            {usual
              ? 'Usually starts ' +
                usual.toLowerCase() +
                ' (' +
                groups.get(usual)!.length +
                ' of ' +
                known +
                ' known starts). '
              : 'No clear usual start. '}
            Left and right face the field from the driver station. Open a match to replay auto.
          </p>
          {[...groups].map(([label, items]) => (
            <div key={label}>
              <h4 className="mb-2 font-medium">
                {label} · {items.length}
              </h4>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                {items.map((t) => {
                  const result = results.find((r) => r.match_key === t.id)!;
                  const fuel = toTeamMatch(result, result.teams[teamNumber]).fuelAuto;
                  const video = rows?.find((r) => r.match_key === t.id)?.autoVideo;
                  return (
                    <div key={t.id} className="min-w-0 text-xs">
                      <a
                        href={'/analysis?tab=match&part=auto&match=' + encodeURIComponent(t.id)}
                        className="block"
                      >
                        <Field timing={t.timing} picture={has2026Field(eventKey)}>
                          <PathLayer traces={[t]} period="auto" />
                        </Field>
                        <span className="flex flex-wrap justify-between gap-1 py-2">
                          <strong className="text-brand">{t.label}</strong>
                          {has2026Field(eventKey) && fuel != null && <span>{fuel} auto fuel</span>}
                        </span>
                      </a>
                      {video && (
                        <a className="text-brand underline" target="_blank" rel="noreferrer" href={video}>
                          Watch auto ↗
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      <TeamVideo team={teamNumber} results={event} />
    </Shell>
  );
}
