<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Verify before you call it done

`npm run verify` (lint, typecheck, tests, build) must pass, and a change a user could see gets `npm run check:browser`. The repo-wide rules are in `../AGENTS.md`; the page map for browser checks is `docs/feature-map.md`.

# Reading attendance

Supabase returns at most 1,000 rows per request, without an error, and `attendance` grows by a row per member per meeting. Read it across meetings only through `allAttendance` in `src/lib/db.ts`, which pages through all of it.
