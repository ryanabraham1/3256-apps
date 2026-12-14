# Mayhem Studio on the site

`/logs/studio?log=<sha256>` opens a team recording in **Mayhem Studio**, the log viewer from the Mayhem desktop app (github.com/ryanabraham1/Mayhem, `app/src/studio`). It replaced the hosted AdvantageScope Lite, which shipped 114 MB of files and downloaded about 550 KB (gzipped) before showing anything; Studio's first load is about 200 KB including fonts, and the whole build is about 2 MB.

## What it does

Graphs, 2D field (season images), 3D field (loads only when a 3D view is added), tables, stats, swerve, joysticks, mechanisms, console and metadata views; dashboards with tabs and folders; bookmarks, measuring, the command palette (⌘K). It opens WPILOG, DS logs, REVLOG, RLOG and CSV from the computer (Open file… or drag and drop) and the team's recordings from **Team logs** in its left panel. The open recording's id stays in the address bar, so the link can be shared. Light/dark and the accent color follow Mayhem's settings in this browser (`mayhem.theme`, `mayhem.accent`).

Not on the web: live NetworkTables (browsers block robot connections from https pages; Studio says so and points to the desktop app), the real 3D field models (the desktop app downloads them), and the agent bridge (off unless `localStorage["mayhem.agent-bridge"]` is `"on"` in that browser).

## How it is hosted

- `public/studio/` is Studio's static build, committed here. It is plain files with relative paths; nothing runs on the server.
- `/logs/studio` (app/(scope)/logs/studio/page.tsx) checks team sign-in, then redirects to `/studio/index.html?log=<hash>`. That page is behind sign-in too (`proxy.ts`, like every page); its scripts, styles and images under `/studio/assets/` are public, as AdvantageScope's bundles were.
- Studio reads three `<meta name="mayhem-studio:…">` tags in its `index.html` (written by the vendor script): `cloud` = `/api/robot-logs`, `back` = `/logs|Robot logs`, `login` = `/login`. With them it lists the library (`GET /api/robot-logs`, team cookie) and opens a recording through `GET /api/robot-logs/<hash>/file` (a 120 s signed URL), refusing anything over 250 MB and anything whose SHA-256 is not the id. Without sign-in the list says so and links to sign in. No recording leaves the browser and none is cached by the service worker (`public/sw.js` skips `/studio/` and `/logs`).
- `/studio/assets/*` are content-named, served with a one-year immutable cache (`next.config.ts`), and skip the session proxy (`proxy.ts`).

## Updating

From this folder, with a Mayhem checkout next to it:

```sh
npm run vendor:studio -- ../../Mayhem
```

That builds Studio there (`vite build --config vite.studio.config.ts`), replaces `public/studio/`, writes the meta tags, and records the Mayhem commit in `public/studio/VERSION.json` (with `uncommittedChanges` if the checkout had any). Commit the result. `tests/studio.test.mjs` checks the build: the meta tags, that every file the page loads exists, no source maps, and that the first load stays under 300 KB gzipped.

The 2D field and controller images are from AdvantageScope (BSD 3-Clause, Littleton Robotics); their license ships at `/studio/licenses/AdvantageScope-Assets.txt`.
