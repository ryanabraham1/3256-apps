# Mayhem Studio on the site

`/logs/studio?log=<sha256>` opens a team recording in **Mayhem Studio**, the log viewer from the Mayhem desktop app (github.com/ryanabraham1/Mayhem, `app/src/studio`). It replaced the hosted AdvantageScope Lite, which shipped 114 MB of files and downloaded about 550 KB (gzipped) before showing anything; Studio's first load is about 200 KB including fonts, and the whole build is about 2 MB.

## What it does

Graphs, 2D field (season images), 3D field (the real season field model, downloaded only when a 3D view is added), tables, stats, swerve, joysticks, mechanisms, console and metadata views; dashboards with tabs and folders; bookmarks, measuring, the command palette (⌘K). It opens WPILOG, DS logs, REVLOG, RLOG and CSV from the computer (Open file… or drag and drop) and the team's recordings from **Team logs** in its left panel. The open recording's id stays in the address bar, so the link can be shared. Light/dark and the accent color follow Mayhem's settings in this browser (`mayhem.theme`, `mayhem.accent`).

Not on the web: live NetworkTables (browsers block robot connections from https pages; Studio says so and points to the desktop app), the team's robot CAD in 3D, and the agent bridge (off unless `localStorage["mayhem.agent-bridge"]` is `"on"` in that browser).

## How it is hosted

- `public/studio/` is Studio's static build, committed here. It is plain files with relative paths; nothing runs on the server.
- `/logs/studio` (app/(scope)/logs/studio/page.tsx) checks team sign-in, then redirects to `/studio/index.html?log=<hash>`. That page is behind sign-in too (`proxy.ts`, like every page); its scripts, styles and images under `/studio/assets/` are public, as AdvantageScope's bundles were.
- Studio reads three `<meta name="mayhem-studio:…">` tags in its `index.html` (written by the vendor script): `cloud` = `/api/robot-logs`, `back` = `/logs|Robot logs`, `login` = `/login`. With them it lists the library (`GET /api/robot-logs`, team cookie) and opens a recording through `GET /api/robot-logs/<hash>/file` (a 120 s signed URL), unpacking gzip when present and checking the SHA-256 of the original recording against its id. Both the download and the unpacked log are limited to 250 MB. Without sign-in the list says so and links to sign in. No recording leaves the browser and none is cached by the service worker (`public/sw.js` skips `/studio/` and `/logs`).
- `/studio/assets/*` are content-named, served with a one-year immutable cache (`next.config.ts`), and skip the session proxy (`proxy.ts`).
- `/studio/ascope/` holds the season 3D field models that ship with Studio (AdvantageScope's field assets, `default-assets-v2` release): `index.json` (each field's config and model files), `<name>/model*.glb.gz` (gzipped; Studio inflates them in the browser) and `LICENSE.txt`. Studio fetches them only when someone adds a 3D field view: about 5 MB for the 2026 field. `index.json` and `LICENSE.txt` are committed; the models (about 9 MB) are gitignored and downloaded before every build and dev server by `npm run studio:fields` (`prebuild`, `predev`), which runs `scripts/fetch-field-models.mjs` (Mayhem's script, copied by the vendor step) on the fields `index.json` lists. A build fails, saying why, if GitHub can't be reached; a dev server starts anyway. Model files are cached for a week; they skip the session proxy.

## Updating

From this folder, with a Mayhem checkout next to it:

```sh
npm run vendor:studio -- ../../Mayhem
```

That builds Studio there (`vite build --config vite.studio.config.ts`), replaces `public/studio/`, writes the meta tags, records the Mayhem commit in `public/studio/VERSION.json` (with `uncommittedChanges` if the checkout had any), and copies Mayhem's `scripts/fetch-field-models.mjs`. Commit the result (git leaves out the field models). `tests/studio.test.mjs` checks the build: the meta tags, that every file the page loads exists, no source maps, and that the first load stays under 300 KB gzipped.

The 2D field and controller images and the 3D field models are from AdvantageScope (BSD 3-Clause, Littleton Robotics); their license ships at `/studio/licenses/AdvantageScope-Assets.txt` and `/studio/ascope/LICENSE.txt`.

## Dashboard sync

Drag a dashboard tab into the **Cloud** section after the tabs (or choose **Sync to cloud** from its menu). It syncs and is shared with the team at once; **Make private** in its menu takes it back. Cloud dashboards not on this device are listed in the Cloud section; click one to open it. Changes save after a short pause. The active tab checks for newer revisions on focus and every 30 seconds. If two devices edit the same version, open the newer version in a separate tab or sync your edits as a new copy. Stopping sync leaves the cloud copy in place.

**Copy team link** in a shared tab's menu, and **Copy link to this view** in Studio's Current log section, give `/logs/studio?log=<sha256>&dashboard=<id>`: this page signs a teammate in and forwards both to Studio, which opens the log in a copy of that dashboard. Copy link to this view asks first, then syncs and shares the dashboard (and in the desktop app uploads the log) when they aren't yet. Teammates open independent copies. **Make private** stops further access to the shared version. It does not retract copies. Layouts contain signal names and view settings. Log data, video files and CAD assets are separate.

Browser requests use the existing Google team session. Desktop users approve access through 3256 Tools. Sign in again if the previous approval covered only recordings. Device upload tokens have no dashboard access. The server checks the account, active team membership, ownership and revision before changing a layout.
