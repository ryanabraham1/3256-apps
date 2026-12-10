<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Keep issue lists consistent everywhere

Issues are rendered in several places: the Tasks pages, a project's Tasks tab (`project-detail.tsx`), and the sub-issue / milestone / initiative issue lists in `detail.tsx`. They all share one row, `IssueRow` in `components/work/collections.tsx`. The Tasks pages and the project tab also share the whole browser (status tabs, search, filters, sort, grouping, list/board, bulk bar): `IssueBrowser` in `components/work/issue-browser.tsx`. When asked to change how issues behave or look (context menu, hover actions, labels, columns, etc.), change those shared pieces so every surface gets it; don't build a one-off list. The issue right-click menu lives in `components/work/issue-menu.tsx` (`useIssueMenu`); reuse it rather than building new menus.

# Work saves are instant; keep them that way

Edits made in place (status, priority, assignee, labels, archive, delete, drag on the board) go through `quick()` in `components/work/workspace.tsx`: the change shows immediately, saves in the background through the queue in `lib/work-store.ts`, and is undone with a toast if the server refuses it. Don't disable controls while a save is in flight, and don't add `revalidatePath` to `mutateWork` (it re-downloads the whole workspace on every edit; the saved rows are returned instead). Pages inside `/work` switch with `go()` (history.pushState), not `router.push`, so navigation never waits on the server.

# Pages the browser keeps

The browser keeps a page for 3 minutes after you leave it (`staleTimes` in `next.config.ts`), so switching back is instant. `lib/refresh-scope.ts` decides when a kept page is out of date: the database's "changed" pings name a table, and `pageShowsTable` says which pages show it. If you add a table to a page, make sure it has a `*_changed` trigger and `pageShowsTable` covers it. A save that doesn't go through a server action with `revalidatePath` must call `noteChange(table)`.

# Verify before you call it done

`npm run verify` (lint, typecheck, tests, build) must pass, and a change a user could see gets `npm run check:browser`. Signed-in pages are covered by the end-to-end tests (`npm run test:e2e`, see `e2e/README.md`): a local app and database with a fake test user, run on every PR by `.github/workflows/e2e.yml`. When you change a signed-in flow, add or update a test there. The repo-wide rules are in `../AGENTS.md`; the page map for browser checks is `docs/feature-map.md`.

To look at or click through signed-in pages on the real data yourself, use the agent account, not a person's: `npm run agent -- dev`, sign in with `npm run agent -- session`, and when you're done `npm run agent -- undo` puts back everything it changed (`docs/agent.md`).
