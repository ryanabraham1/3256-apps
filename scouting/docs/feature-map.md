# Scouting feature map

How to reach and check each screen in a browser. The browser check
(`npm run check:browser`, see `../../tools/browser-check/SKILL.md`) visits the pages listed in
`../browser-check.json`; this file is what you read when you need to click deeper. Keep it
current: when you add, rename or move a screen, a tab or a `data-testid`, update this file in
the same PR.

## Everywhere

- Routes live in `src/routes/router.tsx`. Nothing needs a sign-in: a silent anonymous Supabase
  session satisfies RLS.
- A crashed screen shows `data-testid="route-error"`, heading "Something went wrong", with
  "Reload" and "Go home". Seeing this is always a failure.
- A lazy route that is still loading shows `role="status"` "Loading scouting tools…".
- Redirects: unknown paths → `/`; `/pit` → `/scout?mode=pit`; `/admin` → `/dashboard?tab=settings`.
- Station menu (`src/components/StationMenu.tsx`): trigger `station-menu-trigger`
  (aria "Open menu") opens `station-sheet` with `station-scout`, `station-analysis`,
  `station-lead`. At `md`+ there is also a `station-switch` nav (aria "Stations").
  Search is `app-search-trigger` (aria "Search", Cmd/Ctrl+K).
- Tabs: on phones a fixed bottom nav with `data-testid="<prefix>-<id>"` and
  `aria-current="page"`; at `md`+ a `role="tablist"` instead, **without those test ids**, so
  on desktop find tabs by role and name.

## Pages

| Path | What it is | How to get there | Working looks like |
| --- | --- | --- | --- |
| `/` | Home | start | `home-screen`, h1 "Pick your station"; links `home-go-scout`, `home-go-analysis`, `home-go-dashboard` |
| `/scout` | Scout home | Home → Scout | `scout-home`, h1 "Scout". No event: `scout-no-event`. Event but no scouter: `scout-name-picker` "Who are you?" with `scout-name-filter` and `scout-name-option-<name>` |
| `/scout?tab=matches` | Pick a match to scout | Scout → Matches | h1 "Matches"; `#mp-match`, `#mp-team`, `scout-start-capture` (disabled until both filled); `nav-qr-send`, `nav-qr-receive` |
| `/scout?mode=pit` | Pit scouting | Scout → Pit scouting | h1 "Pit scouting". `?pitTeam=<n>` preselects a team |
| `/scout?edit=<reportId>` | Reopen a report | My data → edit | capture flow on that report |
| `/scout/tutorial` | Practice sandbox, no real data | Scout → "Open tutorial" | `tutorial-hub`, h1 "Choose what to practice"; `tutorial-hub-match`, `tutorial-hub-pit` |
| `/scout/picklist` | Read-only picklist | Scout → Picklist | `scout-picklist`, h1 "Picklist"; no event: `scout-picklist-empty` |
| `/my-data` | This scout's reports | Scout → My data | `my-data`, h1 "My data"; empty: `my-data-empty` |
| `/qr/send` | Send reports by QR | Scout → Matches → Transfer & backup | h1 "Transfer by QR"; `qr-send-empty` or `qr-frame` |
| `/qr/receive` | Receive reports by QR (needs a camera) | same | h1 "Transfer by QR"; no scouter: `qr-receive-needs-scouter` |
| `/sync` | Sync status | scout header pill, or desktop tab "Sync & transfer" | `sync-status`, h1 "Sync status", `sync-status-now` |
| `/analysis` | Analysis (no lock) | Home → Analysis | `analysis`; no event: `analysis-no-event` |
| `/dashboard` | Lead Dashboard | Home → Lead Dashboard | locked: `lead-dashboard-lock`, h1 "Unlock Lead Dashboard"; unlocked: `dashboard` |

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

## Lead Dashboard (`/dashboard?tab=`)

The dashboard is behind a 5-digit lead code: the `LEAD_CODE` constant in
`src/dash/DashboardScreen.tsx` (a convenience lock, not security). Type it into
`#lead-code` (aria "Lead dashboard code") and press "Unlock dashboard". It stays unlocked for
the tab via `sessionStorage['frc-lead-dashboard-unlocked'] = 'true'`, which a browser script
can set before loading the page. Phone tab test ids are `dashboard-tab-<id>`.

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
