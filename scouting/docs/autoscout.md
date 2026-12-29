# Auto-Scout

The lead dashboard's **Auto-Scout** tab runs [frc-auto-scout](https://github.com/ryanabraham1/frc-auto-scout)
on the team's video computer.

```text
Auto-Scout tab ── autoscout_enqueue / autoscout_cancel ──► autoscout_job
                                                               ▲
Video computer ── calls out every 5–15 s ──► autoscout-worker ─┘
                                                │
                                                └──► autoscout_result, autoscout_worker
```

The computer is never reachable from the internet. Jobs wait in Supabase while it is off, and
results land with every browser closed. It holds one worker token and no Supabase key; the
database keeps only the token's SHA-256 in `autoscout_worker_secret`.

## Job types

| Type | Footage | Limits |
|---|---|---|
| Live stream | Records from the live edge and clips each match once TBA posts its `actual_time`, then scouts it unless that option is off | Only matches after recording starts. YouTube can't clip backwards from a stream still live |
| Ended stream | Clips each match at `actual_time - stream start` | Twitch needs a pasted VOD link: a channel has no history |
| Match videos | TBA's per-match videos | Those can land hours late |

An event must be calibrated first. **Calibrate** on the tab grabs a frame from the stream, you tap
the landmarks and check the field drawn over the picture, and the computer saves it. The hub taps
decide which side of the field the camera is on; if they can't, it asks for better points instead of
guessing. Jobs for an uncalibrated event are refused with a reason. Selected matches can also be
reanalyzed, or have their scoreboard or bumpers re-read, without touching the video again.

Stream jobs need no link. A live job follows whichever of the event's TBA streams is actually on
air, and an ended-stream job tries the right day's YouTube stream, then the Twitch archive, then
TBA's match video. A pasted link overrides that.

TBA's link can be dead: at 2026mttd the day's YouTube stream stopped after 6 minutes and the event
carried on on Twitch.

A manual "Sync to match start" calibration (`webcast_sync`, source `manual`) overrides the
platform's stream start time for ended-stream jobs.

The computer takes about 7 minutes per match on an RTX 3060, close to qualification cycle time,
so a live job can back up in a busy block and catch up in breaks. Nothing is dropped.

## Robot paths

The Match page replays all six robots from above. The Team page overlays one robot's matches, turned
to the blue side so its autos line up. Both can show a replay, drawn paths or a heatmap, for auto,
teleop or the whole match (`src/dash/RobotPathViewer.tsx`).

A path holds only positions a camera saw. A robot is typically seen for about half a match and less
in auto, so each one shows its percentage. Short gaps are dotted and longer ones are blank.

## 3D replay

**Watch in 3D** on the Match page draws a processed 2025 or 2026 match on a 3D field
(`src/dash/MatchReplayCard.tsx`). When the video on the page is the one Auto-Scout analyzed, or the page
is synced to match start, the video is the clock and the replay's controls drive it. Otherwise the replay
runs on its own clock. It works from results already stored; results sent after the video computer is
updated also carry the broadcast score over time and which side the camera was on.

- Solid robots were seen by a camera. Faded ones are estimates across short gaps, and a dashed box waits
  where a robot was last seen. Rolling 2026 fuel is simulated. The replay's **?** button explains this.
- The viewer and three.js (about 230 KB compressed) are a lazy chunk in `assets/replay3d/`, left out of the
  service worker's precache. A device that opened a replay once keeps the viewer for offline use.
- The field is FIRST's own CAD, cut down to about 0.5 MB a season (`src/replay3d/models/`, sources and licenses in
  its `CREDITS.md`). It downloads when a replay opens; without it the viewer draws its simpler field.
- Robot shapes are a few archetypes plus one row of colors and parts per team, in
  `src/replay3d/ourlooks.js`.

`src/replay3d/` is a copy. Change the original, `autoscout/web/static/replay3d/` in frc-auto-scout (its
`docs/REPLAY_FORMAT.md` describes the data), then copy it here. Keep this folder's own `three.js`, which
uses the npm package:

```bash
cp <frc-auto-scout>/autoscout/web/static/replay3d/*.{md,ts,txt} src/replay3d/
for f in <frc-auto-scout>/autoscout/web/static/replay3d/*.js; do
  [ "$(basename "$f")" = three.js ] || cp "$f" src/replay3d/
done
cp -r <frc-auto-scout>/autoscout/web/static/replay3d/models src/replay3d/
```

Most of it comes from [FRC Vision Scout](https://github.com/jonathannorris/frc-vision-scout) by Jonathan
Norris (MIT, `src/replay3d/LICENSE-frc-vision-scout.txt`).

## Data rules

`autoscout_result` holds automated estimates and is deliberately separate from human reports.
They appear, labelled, on the Team and Match pages and as an Auto Fuel ranking column
(`src/dash/autoScoutStats.ts`). They don't feed predictions or scouted aggregates: a human and an
automated report of one match are not two independent observations.

## Deploy

```bash
npx supabase db push
npx supabase functions deploy autoscout-worker
```

To set or rotate the token, put the new SHA-256 in the private table, then update the computer:

```sql
insert into autoscout_worker_secret (token_sha256) values ('<sha256 hex of the token>')
on conflict (id) do update set token_sha256 = excluded.token_sha256;
```

Computer setup is in the frc-auto-scout repo: `docs/SCOUTING_APP_INTEGRATION.md`.
