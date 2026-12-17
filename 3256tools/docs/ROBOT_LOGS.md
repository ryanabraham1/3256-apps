# Shared robot log library

`/logs` adds team-authenticated WPILOG browsing, upload, and evidence-linked power/robot diagnostics: a report with **Health** and **Power**. Graphs of any signal and the robot on the field are in Mayhem Studio (**Signals and field in Studio** beside the tabs, or **Open in Studio**). Local imports are analyzed in a browser worker. Logs can be opened through a shared `/logs?log=<sha256>` link after signing in with the existing team code.

## Production setup

1. Apply **only** `supabase/migrations/20261110223420_robot_log_library.sql` to the same Supabase project used by this deployment. It creates the RLS-enabled metadata table and private `robot-logs` storage bucket. Do not apply unrelated historic migrations to an existing database.
2. Keep the existing server-side Supabase URL/service-role configuration and team-session settings. The service key must stay server-side. No public bucket or anonymous table policy is needed.
3. Apply `supabase/migrations/20261111170000_robot_log_devices.sql` for per-device upload tokens. Signed-in teammates then open **Logs → Connect Mayhem**, name their laptop, and copy the token into Mayhem (**Robot → Team upload → Device upload token**). Tokens look like `mhm_…`, are shown once, and are stored only as a SHA-256 hash. Each device shows when it was last used and can be revoked immediately; logs it already uploaded stay. Device tokens permit uploading only. The older shared `ROBOT_LOG_UPLOAD_TOKEN` server variable still works if set, so existing installs keep uploading; remove it once every laptop has its own token.
4. Deploy this branch, then verify with a synthetic or approved WPILOG: upload from `/logs`, refresh the library, open its share link in another signed-in session, play/scrub, and confirm unsigned requests cannot browse/download it. Then test a Mayhem desktop upload and a retry after an interrupted confirmation.

Production is live at https://3256tools.vercel.app/logs. On 2026-11-10 the migration was applied to the existing team project, private storage/RLS were verified, and an upload-only device token was configured. A labeled synthetic recording was uploaded through both the API and installed Mayhem desktop; authenticated share-link download, hash verification, playback, findings, and graphs in the hosted log viewer were checked. Upload tokens were verified unable to browse/download. Physical robot collection and real-match diagnostic accuracy remain unverified.

Each shared recording has **Open in Studio**, which opens it in Mayhem Studio, the full log viewer from the Mayhem desktop app, hosted on this site (graphs, 2D/3D field, tables, stats, swerve, console, dashboards). Studio also lists the team library itself. See [STUDIO.md](STUDIO.md) for how it is built, updated and secured.

## Shared analyses (less egress)

Logs are parsed and analyzed in the browser. So a log isn't downloaded by every teammate who looks at it, the first person to read a library log saves its analysis summary for the team (`robot_log_analyses`, migration `20261214170000_robot_log_analyses.sql`; `lib/robot-logs/shared.ts`). It holds the findings, power numbers, current breakdown, signal names, and the battery voltage and total current graphs reduced to each slice's low and high: well under 120 KB for a full match, against 8–27 MB for the gzipped log. Opening a library log then shows that summary without touching Storage. Only **Load full log** (the signal mapping editor), a saved custom mapping, or **Open in Studio** downloads the log itself. The library list reads each log's verdict (red flags, warnings, lowest voltage) from the same table.

`GET /api/robot-logs/<hash>/analysis?v=<SHARED_VERSION>` returns it (404 until someone saves one; 409 when the page is out of date) with `Cache-Control: private, max-age=86400, immutable`, so a browser asks once per log. `POST` saves one; signed-in teammates and devices may save, only for ready library logs, only for the current version, and the first save for a version stays. Summaries are keyed by `SHARED_VERSION`, a hash of the synced parser and analysis code plus the summary format: any change to them makes old summaries stale, and the next full open saves a new one. Rows go with their log on delete. Until the migration is applied, the page falls back to downloading the log as before.

Each browser also keeps its last 8 fully read logs (up to 12M samples) in IndexedDB (`lib/robot-logs/cache.ts`), so reopening one reads nothing at all.

## Upload path

`POST /api/robot-logs` accepts small metadata `{name,size,sha256}` after cookie or upload-token authorization and returns a signed private-storage upload URL. The client uploads the original binary directly with `Content-Type: application/octet-stream`; it does not pass through a Vercel function body. The client then posts `{complete:true,sha256}`. The server checks the stored size and makes the recording visible. A repeated start recovers an interrupted confirmation. Duplicate content is keyed by SHA-256.

The library API (`GET /api/robot-logs` and `/api/robot-logs/<hash>/file`) accepts the team cookie or a per-device `mhm_` token from Connect Mayhem, which Mayhem uses for its Team cloud list. The legacy shared `ROBOT_LOG_UPLOAD_TOKEN` stays upload-only. `/api/robot-logs/<hash>/file` returns a private signed download URL valid for 120 seconds. Library/file responses are not cacheable. Browser downloads verify the actual SHA-256 before parsing. The server uses the client's hash for naming/deduplication and validates size; it does not independently hash the entire remote object during confirmation. Device tokens should therefore be limited to trusted team laptops, and revoked when a laptop leaves the team.

Team admins can delete a recording from its page (`DELETE /api/robot-logs/<hash>`): it removes the stored file, then the library row. Device and upload tokens can never delete. There is no automatic retention cleanup of pending uploads yet. Monitor storage usage and failed pending rows. Signed URLs are bearer capabilities until they expire.

## Folders

Recordings can be filed into folders, with `/` for a folder inside another (`Week 2/Quals`). Migration `20261214180000_robot_log_folders.sql` adds the nullable `robot_logs.folder` column (1–80 characters, each part trimmed), an index for listing one folder, and two service-role-only functions: `robot_log_folders()` (every folder and its count of ready recordings) and `rename_robot_log_folder(old_name, new_name)` (renames a folder and the folders inside it in one statement; a null new name unfiles their recordings). The migration is additive: the list, upload and file routes keep working without it, with no folders.

- `GET /api/robot-logs` returns each recording's `folder` and `folders: [{name, count}]`; `?folder=<name>` lists one folder's recordings (not its subfolders'), for a folder whose older recordings are not loaded yet.
- `PATCH /api/robot-logs` `{ids: [sha256, …], folder}` moves up to 100 recordings; `folder: null` removes them from their folder.
- `PATCH /api/robot-logs/folders` `{from, to}` renames a folder; `to: null` deletes it (its recordings become unfiled, never deleted).
- `POST /api/robot-logs` accepts an optional `folder` (Mayhem's upload folder); it files the recording only if nobody has filed it yet.

Moving and renaming take a signed-in teammate (same-site) or a device signed in to Mayhem, like uploads; the legacy shared upload token cannot. In the library, folders are listed in name order with unfiled recordings after them, newest first within each, and each folder opens and closes. A recording has **Move to folder…** (its folder button in the list, or on its page), and can be dragged onto a folder header; a folder's **⋯** menu renames or deletes it. Edits show at once and are undone with a message if the server refuses them. Mayhem's Team cloud list and Studio's Team logs behave the same.

## Analysis and display

The parser supports WPILOG 1.0 scalar values, numeric/boolean arrays, and selected common WPILib structs, including Pose2d. Unknown types are listed. Current limits are 250 MB per file and two million decoded samples. Raw samples remain intact; graph decimation preserves bucket minima/maxima so short spikes are visible. The time strip and graphs share one cursor (click or drag to move it, arrow keys step a second).

Power rules are initial diagnostic thresholds, not proven root causes or a breaker simulation. Missing signals are explicit. Loop/fault/disconnection/state-chatter rules require suitable recorded channels. The robot on the field is Studio's, which draws the season field.

Shared parser, plotting, and analysis sources are copied from Mayhem with `node scripts/sync-team-log-core.mjs /path/to/3256-Tools` in the Mayhem repository. Keep these sources aligned when changing either client.

## Validation

```sh
node --test tests/robot-logs.test.mjs tests/robot-log-folders.test.mjs
npx eslint components/robot-logs app/api/robot-logs lib/robot-logs 'app/(app)/logs'
npm run build
```

Route tests cover token scope, metadata bounds, signed upload/recovery, and stored-size mismatches. They use mocks and do not prove production storage is configured. Local browser file parsing should also be tested with a generated recording and a real robot recording before release.
