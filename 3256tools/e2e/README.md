# End-to-end tests

Real-browser tests of the signed-in app, on a local copy of the app and database.

```bash
npm run test:e2e              # from 3256tools/
npm run test:e2e -- --stop    # also stop the local Supabase afterwards
```

`run.mjs` starts a local Supabase in Docker (`supabase start --workdir e2e`), resets it to
`../supabase/migrations` plus `supabase/seed.sql`, builds the app, starts it on
`http://127.0.0.1:3100` pointed at that database, and runs `*.test.mjs` in Chromium.
Screenshots of every page the tests open go to `.verify/e2e/` (gitignored); in CI they're
uploaded as the `e2e-screenshots` artifact.

The same run happens on every pull request that touches `3256tools/`, `tools/` or
`.github/` (`.github/workflows/e2e.yml`). It needs no secrets.

## The test login

`seed.sql` adds one fake user, `e2e-member@example.com`, with a throwaway password and a fake
Google identity, plus a `work_access` row (role: member). The tests sign it in with that
password against the **local** Supabase and hand the session cookies to the browser
(`helpers.mjs`).

The app itself is unchanged: it still only offers Google sign-in, and there's no test-only
route or flag in it. The password works only because this user exists in the local database.
The hosted project has no such user and these files are never linked or pushed to it.
`helpers.mjs` and `run.mjs` also refuse to run unless the app and Supabase URLs are on this
computer.

## What's covered

- Signed out, a gated page (`/tracker/plan`) lands on `/login`.
- The test user reaches home, and every main page loads signed in with no sign-in redirect,
  no "Couldn't load data." / "Not found." page and no uncaught browser error.
- Work keyboard shortcuts: G then P / T jump between pages; search (Ctrl+K) highlights a
  result and Enter opens it.
- The board shows an In Progress tube part.
- Cut plan: that part is laid out on the stick on the rack; **Mark cut** → confirm marks both
  copies cut, moves the part to Finished, takes 2 × 200 mm plus kerf off the stick, and the
  plan then shows nothing waiting on stock.
- Tutorials (`tutorials.test.mjs`): every tutorial in `lib/tours.ts` is started from
  Tutorials (`/learn`) and stepped through to Finish, checking each card's title, its
  "n of N" count and the page it's on, then that Tutorials shows it done. One more test ends a
  tutorial part way, resumes it from Tutorials, and ends it with Esc; another starts the Fab
  tracker tutorial at a section from its contents on Tutorials, and checks a tutorial saved under
  an old id (`board`) resumes at its place in the merged one. Each tutorial is recorded
  as a video in `.verify/e2e/videos/` (in the `e2e-screenshots` artifact in CI), paced to be
  watchable; `TUTORIAL_PACE=0` skips the pauses. This file runs before `app.test.mjs`, whose
  last test changes data.

- Attendance sign-in (`attendance-sign-in.test.mjs`): an admin sets an attendance lead on People &
  access; only that person gets a token back to the attendance app.
- Robot logs (`robot-logs.test.mjs`): a 152 s, 481-signal, 50 Hz synthetic match (~3.9M samples, over the
  2 million the page used to refuse) opens and is analyzed (6.8 V sag found, "Large recording" coverage
  note); **Upload to team** saves the team's shared analysis. A second signed-in browser sees the log's
  verdict in the library, opens it from the shared analysis without downloading the log, gets a
  Health and Power with a "Signals and field in Studio" link (no pose playback), a "needs the full log" prompt on the mapping editor, and **Load full log** downloads it once;
  reopening it then reads that browser's saved copy and downloads nothing.
  With the library played by the test, opening another log during an upload shares the uploaded log's
  own analysis, a file dropped during a download stays on screen, and the address and **Copy link**
  only ever name the log on screen.

- Work edits (`work-project.test.mjs`): with saves answered by the test, a due date isn't saved until
  its year is typed, picking the same project again saves nothing, a teammate's description that arrives
  while the editor is open survives leaving it untouched, and a saved view keeps its filters.
  On the board, a card dragged below another stays there after a reload, one dragged to another
  column takes that status, and Esc puts it back.

- Mayhem sign-in (`mayhem-sign-in.test.mjs`): the test user approves `/connect/mayhem`, the browser
  lands on a loopback listener the test runs (standing in for Mayhem's), and the code plus PKCE
  verifier are exchanged at `/api/robot-logs/token` for a token that lists the library, is listed
  as a signed-in device with its last-used time, works only once, and stops working after Mayhem's
  Sign out (`DELETE /api/robot-logs/session`). A link that would send the code anywhere but
  `http://127.0.0.1` is refused.

- Robot-log folders (`robot-log-folders.test.mjs`): the folders migration's rules in the local database
  (untidy names refused; renaming a folder renames the folders inside it, all or nothing), then on
  `/logs` the library groups test recordings by folder, and the test user moves one with **Move to
  folder…**, drags one onto a folder header, collapses a folder, renames one, sees a refused move
  undone with a message, and deletes a folder, whose recordings stay, unfiled.

- Discord bot (`discord.test.mjs`): requests signed with a throwaway key `run.mjs` makes per run.
  Unsigned requests are refused; an unlinked user can't post; `/link`'s link connects the test
  user on `/discord/link` (a tampered token is refused); `/update` autocompletes and saves an
  update as the linked member; "Post to 3256tools" opens the form with the message text and
  saves it with a link back; `/task` and "Make a task" create tasks (assignee, project, details
  with a link back) and refuse unlinked assignees; `/blocked` sets and clears a block and
  `/mytasks` lists it; `/robot-issue` logs a pit issue; `/battery` lists batteries and moves
  one (then back); the app's Discord posts (caught by a local server `run.mjs` points the
  webhooks at) are checked: `/update` to updates as typed, an assignment ping to tasks for a
  teammate but not for yourself, a robot issue to pit; unlinking stops the bot posting. Rows
  it creates are deleted again.

## Demo videos

`npm run test:e2e -- --demos` runs the walkthroughs in `demos/` instead of the tests: the same
local app and test login, with pauses, a pointer dot and captions, recorded to
`.verify/e2e-videos/`. They still fail if a step doesn't do what it shows. In CI they run after
the tests, on a freshly reset database; the video is uploaded as the `multi-select-video`
artifact (also as `.mp4` when the runner has ffmpeg), so a reviewer can watch the change work.

- `multi-select.demo.mjs`: pick a part, shift-click a run, set priority and status for all of
  them, the stock question before a status that takes stock, pick every part shown, delete two
  parts with the confirmation, then shift-click and delete (cancelled) on the BOM.

## Adding a test

Add data to `supabase/seed.sql` (fixed ids, names starting "E2E") and a `test(...)` to
`app.test.mjs` or a new `*.test.mjs`. Files run one at a time, `app.test.mjs` last, on a
freshly reset database; put tests that change data at the end of `app.test.mjs`. Find things by visible text, role and
aria-label (the app has no `data-testid`s; see `../docs/feature-map.md`).

## Needs

- Docker running, and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
  (`supabase` on your PATH, or set `SUPABASE_BIN`).
- `npm install`, then `npx playwright install chromium` (or set `BROWSER_CHECK_CHROMIUM`).
- The first run pulls the Supabase Docker images, which takes a few minutes.
