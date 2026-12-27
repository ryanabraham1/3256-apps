# Attendance feature map

How to reach and check each page in a browser. The browser check (`npm run check:browser`,
see `../../tools/browser-check/SKILL.md`) visits the pages in `../browser-check.json`; read this
file when you need to click deeper. When you add, rename or move a page, a nav link or a
button, update this file in the same PR. The app has no `data-testid`s: find things by visible
text, aria-label and role.

## Sign-in

- Public: `/` (redirects to `/members` if signed in, else `/login`) and `/login`.
- Everything else is under `src/app/(app)/`, whose layout calls `requireLead()`
  (`src/lib/auth.ts`). Without a session it redirects to `/login`.
- `/login`: h1 "Attendance", one button "Sign in with 3256 Tools", which goes to
  `<3256 Tools>/attendance/sign-in` and comes back through `/auth/tools` (not a page) to
  `/members`. `docs/tools-sign-in.md` has the whole flow. Problems show as `role="alert"`:
  `?error=access` "You're not an attendance lead yet…", `?error=setup` "Sign-in isn't set up
  yet…", `?error=failed` "Sign-in didn't finish…".
- Who is a lead is set in 3256 Tools, People & access (`/admin`). **Agents don't sign in**: check
  gated pages only as far as the redirect to `/login`, unless the user gives you a way in.
- Session: httpOnly cookie `attendance_session` (12 hours). Pages open on the lead's own
  subteam; every lead can switch to any other or "All team". Only "All attendance" leads (admin) can
  delete past meetings and move members between subteams.

## Navigation (`src/components/app-shell.tsx`)

`nav[aria-label="Main navigation"]` (and `"Mobile navigation"` on phones): "Check in" →
`/members`, "History" → `/practices`, "Reports" → `/reports`. Footer: role label (e.g. "Fab lead") and "Sign out".
`/dashboard` has no nav link.

Tapping a link shows a grey outline of a page (`role="status"`, "Loading", from
`src/app/(app)/loading.tsx`) until the real page arrives.

`nav[aria-label="Subteam"]` on Check in, a meeting's sheet, Reports and Dashboard switches the roster
(`?group=Fab`, `?group=all`; the open one has `aria-current`). The first tap of the day marks the rest
of the open roster absent, not other subteams. "Export Excel" exports the open roster.

## Pages (all need sign-in)

| Path | What it is | Working looks like |
| --- | --- | --- |
| `/members` | Today's check-in | h1 "Who's here today?" (admin) or "{Group} check-in"; "Everyone is here"; per member `role="group"` "Attendance for {name}" with Here / Late / Excused / Absent (`aria-pressed`); `<details>` "Manage roster" with "Add member". The first tap creates today's practice |
| `/practices` | Meeting history | h1 "Past meetings"; rows link to `/check-in/{id}`; admin-only "Delete" on past meetings |
| `/check-in/[id]` | One meeting's sheet | back link "All practices"; h1 is the meeting title; unknown id → 404 |
| `/reports` | Member reports | h1 "Member reports" or "{Group} reports"; link "Export Excel" → `/reports/export` |
| `/dashboard` | Follow-ups | h1 "Who needs a follow-up?"; button "Start practice" → `/check-in/{id}` |

`GET /reports/export` downloads an .xlsx (sheets Attendance, Member Summary, Meetings).
Writes go through server actions in `src/app/actions.ts`; there are no `/api` routes. Attendance
taps show at once and save in the background (a queue in `attendance-board.tsx`); the buttons
are never disabled while a save is out, and a failed save puts the row back and says so. An open
board re-reads the page every 5 minutes and when its tab comes back, so other leads' taps, roster
changes and a new day show up.

Clicking attendance buttons, "Start practice", "Add member" or "Delete" changes the real
roster and attendance in Supabase. Don't do it in a browser check unless the user asks.
