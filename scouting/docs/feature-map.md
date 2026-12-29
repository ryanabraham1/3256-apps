# Scouting feature map

How to reach and check each screen in a browser. The browser check
(`npm run check:browser`, see `../../tools/browser-check/SKILL.md`) visits the pages listed in
`../browser-check.json`; this file is what you read when you need to click deeper. Keep it
current: when you add, rename or move a screen, a tab or a `data-testid`, update this file in
the same PR.

## Everywhere

- Routes live in `src/routes/router.tsx`. Every page except `/auth/tools` sits behind the
  3256 Tools sign-in wall (`src/auth/SignInWall.tsx`): signed out, it shows `sign-in-page`,
  h1 "Scouting", button `tools-sign-in` "Sign in with 3256 Tools" (which leaves for 3256 Tools,
  so the browser check stops there). The device's sign-in lives in
  `localStorage['tools_sign_in'] = {"name": "<roster name>", "lead": true|false}`; a browser
  script can set it before loading a page to get past the wall (the server also needs a
  `scout_sign_in` row for `select_scouter` to accept that name; see `tests/e2e/helpers.ts`
  `signInDeviceAs`). A silent anonymous Supabase session still satisfies RLS.
- `/auth/tools` is where 3256 Tools sends people back: `tools-sign-in-callback`, "Signing in…",
  or on failure h1 "Couldn't sign in" with the reason and "Try again".
- A crashed screen shows `data-testid="route-error"`, heading "Something went wrong", with
  "Reload" and "Go home". Seeing this is always a failure.
- A lazy route that is still loading shows `role="status"` "Loading scouting tools…".
- Redirects: unknown paths → `/`; `/pit` → `/scout?mode=pit`; `/admin` → `/dashboard?tab=settings`;
  `/sync` → `/my-data`.
- Scout, Analysis and the Lead Dashboard share one header, `station-header`
  (`src/components/StationHeader.tsx`); change its spacing there, never per station.
- Account menu (top right, `account-menu-trigger`): `nav-my-data` "My data & sync" and `sign-out`.
- Station menu (`src/components/StationMenu.tsx`): trigger `station-menu-trigger`
  (aria "Open menu") opens `station-sheet` with `station-scout`, `station-analysis`,
  `station-lead` (leads only, like Home's `home-go-dashboard` and search results). At `md`+ there is also a `station-switch` nav (aria "Stations").
  Search is `app-search-trigger` (aria "Search", Cmd/Ctrl+K).
- Tabs: on phones a fixed bottom nav with `data-testid="<prefix>-<id>"` and
  `aria-current="page"`; at `md`+ a `role="tablist"` instead, **without those test ids**, so
  on desktop find tabs by role and name.

## Pages

| Path | What it is | How to get there | Working looks like |
| --- | --- | --- | --- |
| `/` | Home | start | `home-screen`, h1 "Pick your station"; links `home-go-scout`, `home-go-analysis`, `home-go-dashboard` |
| `/scout` | Scout home | Home → Scout | `scout-home`, h1 "Scout". No event: `scout-no-event`. Event but no scout row yet: `scout-sign-in` "Signing in as <name>…" (binds the 3256 Tools name to the event) |
| `/scout?tab=matches` | Pick a match to scout | Scout → Matches | h1 "Matches"; `#mp-match`, `#mp-team`, `scout-start-capture` (disabled until both filled); `nav-qr-send`, `nav-qr-receive` |
| `/scout?mode=pit` | Pit scouting | Scout → Pit scouting | h1 "Pit scouting". `?pitTeam=<n>` preselects a team |
| `/scout?edit=<reportId>` | Reopen a report | My data → edit | capture flow on that report |
| `/scout/tutorial` | Practice sandbox, no real data | Scout → "Open tutorial" | `tutorial-hub`, h1 "Choose what to practice"; `tutorial-hub-match`, `tutorial-hub-pit` |
| `/scout/picklist` | Read-only picklist | Scout → Picklist | `scout-picklist`, h1 "Picklist"; no event: `scout-picklist-empty` |
| `/my-data` | This scout's reports, sync status, QR transfer, server coverage | account menu → My data & sync, or the header's `connection-pill` | `my-data`, h1 "My data", `sync-panel`, `sync-status-now`; empty: `my-data-empty` |
| `/qr/send` | Send reports by QR | Scout → Matches → Transfer & backup | h1 "Transfer by QR"; `qr-send-empty` or `qr-frame` |
| `/qr/receive` | Receive reports by QR (needs a camera) | same | h1 "Transfer by QR"; no scouter: `qr-receive-needs-scouter` |
| `/analysis` | Analysis (no lock) | Home → Analysis | `analysis`; no event: `analysis-no-event` |
| `/dashboard` | Lead Dashboard | Home → Lead Dashboard | not a lead: `lead-dashboard-lock`, h1 "Leads only", "Sign in again"; lead: `dashboard` |

Capture flow (after "Start scouting"): `capture-field`, `capture-start`, `capture-go`,
`capture-hold`, `capture-feed`, `capture-defense`, `capture-to-review`, `review-save`. The full
list is the tutorial curriculum in `src/tutorial/curriculum.ts`.

## Analysis tabs (`/analysis?tab=`)

`?team=<number>` opens a team, `?match=<matchKey>` a match. Unknown tabs fall back to `next`.
Phone test ids are `analysis-tab-<id>`.

| `?tab=` | Label | Root test id |
| --- | --- | --- |
| `next` (default) | Pit / Pit Display | `dash-next` |
| `team` | Team | `dash-team` |
| `match` | Match | `dash-match` |
| `ranking` | Ranking | `dash-ranking` |

**Ranking** has two views: **Rankings** (the table) and **Match by match** (`&mode=matches`,
`match-rankings`), which draws one dot per match for every robot from the video estimates. Choose the
measure and the sort (average, median, best, most consistent, most improved), tap a row for its
matches or a team number for that team. The season choice and the CSV are there too. Old `?tab=video`
links open Ranking.

On **Team**, the **Video** section (`team-sec-video`) has the heatmap, autos by start, and the robot's
own matches with its event rank. Each mini field opens `?tab=match&part=auto&match=…`. On **Match**,
scroll below the path viewer for the six-robot table and the 2026 shot and pass map.

Match tab, for a 2025 or 2026 match Auto-Scout processed: `match-replay-open` ("Watch in 3D") opens
`match-replay` beside the video (below it on a phone). `match-replay-note` says "Follows the video" or
"Not linked to the video".

## Lead Dashboard (`/dashboard?tab=`)

The dashboard opens only for scouting leads: people an admin ticked **Scouting lead** for in
3256 Tools (Settings → People). The flag arrives with the device's sign-in
(`localStorage['tools_sign_in'].lead`). The account menu's "Sign out" signs the device out.
Phone tab test ids are `dashboard-tab-<id>`; `board`, `autoscout` and `settings` are in the
sheet behind `dashboard-tab-more`.

| `?tab=` | Label | Needs an event | Root test id |
| --- | --- | --- | --- |
| `strategy` (default) | Strategy | yes | `dash-strategy` |
| `board` | Ryan's Board | yes | `ryans-board` |
| `scouters` | Scouters | no | h1 "Scouters" |
| `picklist` | Picklist | yes | `dash-picklist` |
| `draft` | Draft | yes | `dash-draft` |
| `autoscout` | Auto-Scout | yes | `autoscout-tab` |
| `settings` | Settings | no | `setup-tab`, h1 "Settings" |

Aliases: `setup` → settings, `scouter`/`roster` → scouters. Event-gated tabs with no event
show `dashboard-no-event`.

## Seeing screens with data

Most screens are empty without an active event. **Don't fix that by turning on demo mode or
changing the active event yourself**: both change the shared active event on the live
backend, so every scout's device follows it, and leaving demo mode deletes the demo data. Ask
the user first. To check a screen's layout with data, prefer the unit tests and the tutorial
sandbox (`/scout/tutorial`), which uses no real data.
