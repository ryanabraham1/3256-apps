# 3256 Tools feature map

How to reach and check each page in a browser. The browser check (`npm run check:browser`,
see `../../tools/browser-check/SKILL.md`) visits the pages in `../browser-check.json`; read this
file when you need to click deeper. When you add, rename or move a page, a nav link or a
button, update this file in the same PR. The app has no `data-testid`s: find things by visible
text, aria-label and role. Most pages use `PageHead` (`components/fab-ui.tsx`): an eyebrow and
an h1. On a tool's top-level pages the eyebrow is the tool's name ("Batteries", "Fab stock",
"Tracker", "Pit"), left out where the h1 already is the tool's name; detail pages use it for context.

## Sign-in

- Google sign-in through Supabase only (`POST /api/login` returns 410; team codes are retired).
- `proxy.ts` → `lib/work-session.ts`: with no session, `/api/*` gets 401 JSON and every other
  page redirects to `/login?next=<path>`. Exempt: `/login`, `/work/login`, `/auth/work/*`,
  `/api/robot-logs*` (they check auth themselves). Not matched at all, so public: `/binder`,
  static assets, the manifest, icons and `sw.js`.
- After sign-in, `getWorkUser()` (`lib/work-auth.ts`) also needs a confirmed Google email and an
  enabled `work_access` row. Roles: admin, member, viewer (viewer can't write on pit pages).
- `/login`: h1 "3256", label "FRC Team", one button "Sign in with Google". `?error=access` →
  "This Google account isn't on the team…"; `?error=provider` → "Google sign-in is
  unavailable…"; other errors → "Sign-in didn't finish…".
- **Agents don't sign in to the real site.** Check gated pages there only as far as the redirect
  to `/login`, unless the user gives you a signed-in browser. To test signed-in pages, use the
  end-to-end tests (`npm run test:e2e`, `e2e/README.md`): a local copy of the app and database
  with a fake test user, run on every PR.

## Header (`components/header.tsx`)

Home link aria-label "3256 Tools home". App switcher `nav[aria-label="App"]`: Batteries →
`/battery`, Fab stock → `/stock`, Tracker → `/tracker`, Pit → `/pit`, Work → `/work`, Robot
logs → `/logs`. Per-app tabs in `nav[aria-label="Primary"]` sit in the header from 1024px up and along
the bottom edge at narrower sizes. In the header, the per-app tabs sit below the app switcher.
The Account menu holds "Tutorials" (→ `/learn`), the theme toggle, "Sign out" and
"Admin" for admins. Every Batteries page offers "Search batteries" and the "Competition
mode" toggle. The search sets `?q=` on the board or battery roster. The Stock rack and
Tracker board have their own search fields.

## Pages (all need sign-in except `/login` and `/binder`)

| Path | Working looks like |
| --- | --- |
| `/` | h1 "Team tools"; "Take a short tutorial" link; next Work task and ready battery at the top; "Tasks" shortcut in Work; tools, Robot logs and account farther down |
| `/learn` | eyebrow "Help", h1 "Tutorials"; a card per tutorial, grouped by area, each with "Start" (aria "Start: <title>", then "Resume" / "Take again"); the Tracker card lists its sections (nav "<title> sections", buttons "Start at <section>: <title>") |
| `/admin` | admins only (others get "Not found."); h1 "People & access"; each person has a "Scouting lead" checkbox (aria "Scouting lead: <email>") and an attendance select (aria "Attendance lead: <email>"): "No attendance", one subteam, or "All attendance" |
| `/scouting/sign-in` | not a page: the scouting app sends people here (`?return=<scouting>/auth/tools&state=…`); signed out it goes to `/login` first, then redirects back to scouting with a signed token. Needs `SCOUTING_SIGN_IN_SECRET` and `SCOUTING_APP_URL` |
| `/attendance/sign-in` | the same for the attendance app (`?return=<attendance>/auth/tools&state=…`); only attendance leads get a token, anyone else goes back with `error=access`. Needs `ATTENDANCE_SIGN_IN_SECRET` and `ATTENDANCE_APP_URL` |
| `/battery` | h1 "Which battery next?"; "Use this battery" (or "Pre-match check" in comp mode) |
| `/battery/log` | h1 "What's happened"; "Export CSV" |
| `/battery/batteries` | tab "All batteries" ("All" in the phone tab bar), h1 "All batteries"; "Add battery", "Export summary", "Export all data" |
| `/battery/batteries/new` | h1 "Add a battery" |
| `/battery/batteries/[name]` | h1 is the battery name; "Log usage", "Log charge", tests, "Flag incident" |
| `/battery/comp` | h1 "Match day" |
| `/battery/settings` | h1 "Thresholds & access" |
| `/stock` | eyebrow "Fab stock", h1 "Rack"; "Add material", "Export CSV" |
| `/stock/new`, `/stock/[id]`, `/stock/[id]/edit` | add / view / edit a piece |
| `/stock/shopping` | h1 "Shopping list" |
| `/stock/log` | h1 "What's been cut" |
| `/stock/kit` | h1 "Pit kit" |
| `/stock/setup` | h1 "Setup" |
| `/tracker` | h1 "Machining"; "Add part", "Search the tracker", status chips, and a visible "Edit" button on every part row and phone card that opens the part editor (including stock material, dimensions, length and rack stock); Status chips wrap onto more rows on narrow screens; on a computer the sheet shows its main columns, including Stock Material/Type (with rack stock under it), Stock Dimensions and Length (the Move and Delete icons keep their own space at the end of the part cell and show on row hover or focus); the "All columns" toggle (pressed while on) switches to the full sheet and back, and a "Scroll sideways" hint appears on the same row when table columns extend beyond the viewport. Phones open "Filters" for bot/subsystem/machine and "Import & more" for quick add, stock matching, subsystem setup and sheet import; on a computer the quick-add row stays out and "Import & more" (after the filter selects; Escape or a click outside closes it) opens only Auto-match stock, Subsystems and Import from sheet. With no parts, the empty state's "import them from the sheet" opens the import directly. Tick a row's box ("Pick …", shift-click for a run) and the "Change the picked parts" bar appears. On a phone, open "Actions" to set status, priority, subsystem, bot, machine or Fab DRI, or delete after confirming. "Clear" empties the selection. |
| `/tracker/print` | h1 "3D printing"; same filters and bulk actions (material instead of machine); "Get STLs from Onshape" and "Download selected" stay above the table on a computer (under "Import & more" on a phone) |
| `/tracker/board` | h1 "Board" |
| `/tracker/plan` | h1 "Cut plan" |
| `/tracker/designs` | h1 "Designs"; Onshape account and "Add a design" |
| `/tracker/bom` | h1 "COTS BOM"; pick boxes (shift-click for a run), "Pick all shown", the picked bar with "Edit picked…", Mark status, Spares, Move to subsystem, "Delete…" (asks first) |
| `/tracker/machines` | h1 "Machines" |
| `/tracker/[id]` | h1 is the part name |
| `/pit` | h1 is the event name, or "Pit checklist"; "Start a checklist" |
| `/pit/run/[id]`, `/pit/problems`, `/pit/review`, `/pit/setup` | run, "Problems", "Review", "Setup" |
| `/logs` | eyebrow "Robot logs", h1 "Recordings"; "Connect Mayhem" (with one line: "Laptops signed in to Mayhem upload their robot logs here"; the dialog lists signed-in laptops and tokens, revocable), "Open a .wpilog", "Team library" (once any recording is in a folder: one header per folder, e.g. "Week 2, 4 recordings", then "Unfiled"; each recording's folder button opens "Move … to a folder"; a folder's "Folder actions for …" menu has "Rename folder…" / "Delete folder…"); with an empty library the viewer says "No recordings yet" |
| `/connect/mayhem?state=…&code_challenge=…&code_challenge_method=S256&redirect_uri=http://127.0.0.1:<port>/callback&device=…` | Mayhem's "Sign in with 3256 Tools": eyebrow "Robot logs", h1 "Connect Mayhem"; "Mayhem on this computer wants to read and upload robot logs for team 3256", "Name this computer", Cancel / Approve. Approve sends the browser to Mayhem's loopback address with a single-use code. Any other redirect shows "This link didn't come from Mayhem" |
| `/logs/studio?log=<hash>` | signs in, then opens Mayhem Studio at `/studio/index.html?log=<hash>`: the recording opens on a dashboard; the left panel lists "Team logs"; "Robot logs" goes back; a sun/moon button switches light/dark. `/logs/advantagescope` redirects here |
| `/work/{section}/{id?}` | sections home, issues ("Tasks"), my-issues ("My work"), projects, robot, initiatives, views, documents, inbox, updates, archive, settings; sidebar `nav[aria-label="Work navigation"]`. List pages have no Work bar: the heading shows "Work" above the page title. Inside a task or project the bar above is the way back to its list; on a phone a project page shows a back button and the project name above its view tabs instead, and "Open navigation" and "Open command menu" sit in the app header. On a phone the Work menu opens as a modal drawer: focus moves in and stays there, and Escape or a tap outside closes it and returns focus to "Open navigation". "Saving…" shows as a small pill at the bottom when there is no bar. On a computer Work is compact and fills the window under the header; "New task" is in the sidebar on a computer (the only one there) and in the Tasks heading on a phone; "More" for Archive & trash, and "View" for sort, grouping and layout. Tab moves through the status filter buttons, and Space or Enter applies the focused filter. Escape closes the task composer and returns focus to its opener. Keys: `C` new task, `⌘/Ctrl K` search (arrows move, Enter opens), `G` then `T`/`H`/`M`/`N`/`P`/`R`/`I`/`U`/`S` jumps to a page, `J`/`K` walk a task list (Enter opens, `X` picks), `/` search box, `?` guide |
| `/work/projects` | Click a project card, timeline name, or timeline bar to open its Tasks tab. Overview, Activity, and Updates stay available. The project context menu offers "Preview project". On a phone the project name stays visible in the header, and Timeline shows dates alongside the project name and a scroll hint when there is more calendar off-screen. Both index views share a "New project" button. In a project, "Properties" toggles the desktop sidebar. On phones, it reveals and focuses the Properties heading. "Close properties" returns focus to the action. |
| `/discord/link?token=…` | h1 "Link your Discord account"; "Link account" (from the bot's `/link`), "Unlink Discord"; status text in `role="status"`. See `docs/discord-bot.md` |
| `/binder` | public technical binder; team/season link to the robot, anchors "Contents", "Mechanical" and "Software" clear the sticky navigation, and the theme toggle is visible on phones |

## Tutorials (`lib/tours.ts`, `components/tour.tsx`)

Optional walkthroughs, one per area: Start here, Batteries, Fab stock, Tracker, Pit, Work,
Robot logs. Tracker is one long tutorial in sections (Machining & 3D print, Board, Cut plan,
COTS BOM, Onshape & machines): each step's `section`, shown under the card's "n of N" and as a
table of contents on `/learn` that starts the tutorial at any section. The sections used to be
tutorials of their own (`tracker`, `board`, `plan`, `bom`, `onshape`); `MERGED_TOURS` maps those
ids to their section, so a browser's saved tutorial or progress under an old id picks up there.
Started from `/learn`; progress is kept in this browser (`localStorage` keys `3256-tour-active`
and `3256-tour-progress`), nothing goes to the server. While one runs, a card
(`role="dialog"`, named by the step's title) shows "<tutorial> · n of N", "End tutorial",
"Back" and "Next" / "Finish", and a ring highlights what the step is about. Nothing is blocked:
the page underneath still works, and Esc ends the tutorial. On another page, a "Tutorial
paused" pill offers "Resume" and "End". After Finish, "<tutorial> tutorial done." with a "More
tutorials" link.

Steps find what to highlight with `data-tour="…"` attributes (or an aria-label / heading); a step
whose target isn't on screen shows its card in the middle instead. When you rename, move or
remove something a tutorial points at or describes, update `lib/tours.ts` in the same PR.
`tests/tours.test.mjs` checks every step's page exists, every `data-tour` hook it names is
still in the components, sections are each one unbroken run, and old ids resolve; `e2e/tutorials.test.mjs` steps through every tutorial in a browser.

Error states: `(app)/error.tsx` "Couldn't load data."; the 404 page "Not found." with "Back to
tools". Seeing either on a page you changed is a failure.

API handlers live in `app/api/` (CSV/xlsx exports, robot logs, work snapshot/save, parts files).
All check auth. The Logs page must stay in sync with Mayhem: see `CLAUDE.md`.
