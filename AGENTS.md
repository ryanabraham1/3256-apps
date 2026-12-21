# AGENTS.md

Rules for coding agents working anywhere in this repo. Each app also has its own
`AGENTS.md` (`attend/`, `scouting/`, `3256tools/`) with how that app works; read it before
changing the app.

The repo holds three separate apps, each with its own `package.json` and lockfile. Run npm
commands inside the app's folder, never at the root. `main` deploys straight to production
on Vercel, so every change goes in through a pull request.

## You're not done until it's verified

Before you say a change is done, ready or fixed:

1. **Run verify** from the repo root and make it pass:

   ```bash
   node tools/verify.mjs          # every app you changed (vs origin/main + uncommitted)
   node tools/verify.mjs scouting # one app
   ```

   It runs each changed app's `npm run verify`:

   | App | verify runs |
   | --- | --- |
   | `attend` | lint, typecheck, tests, build |
   | `scouting` | lint, typecheck, unit tests, build |
   | `3256tools` | lint, typecheck, tests, build |

   A change under `tools/` or `.github/` verifies every app. The same checks run on every pull
   request (`.github/workflows/verify.yml`), so skipping them only moves the failure there.

2. **Check it in a browser** if a user could see the change (a page, component, style, route
   or data loading): `npm run check:browser` in the app, then look at the screenshots. See
   `tools/browser-check/SKILL.md`.

3. **Say what you ran** in your final message or PR: which commands, and whether they passed.
   If something failed that your change didn't cause, say so plainly. Never call work verified
   when a check failed or didn't run.

Never make a check pass by weakening it: no deleting or skipping tests, no `.only`, no
`eslint-disable` or `@ts-expect-error` to silence a real problem, no lowering the coverage
thresholds. Fix the code, or stop and explain.

## Keeping the code easy to copy

Agents copy whatever patterns they find, good or bad, so:

- Follow the existing pattern in the app before inventing a new one. If the existing pattern
  is the problem, fix it everywhere or ask, don't add a second way.
- When the same mistake comes up twice, add a lint rule to `tools/eslint/guardrails.mjs` (or
  an app's `eslint.config.mjs`), fix the existing code, and turn the rule on, so lint stays
  green.
- Keep one-off files out of the app roots: screenshots go in `.verify/` (gitignored), notes
  and bug reports in `docs/`.

## Secrets

- Server secrets (Supabase secret/service-role keys, session secrets, access codes, tokens,
  webhook URLs) never reach the browser and never get a `NEXT_PUBLIC_`/`VITE_` prefix. In the
  Next.js apps, any file that reads one starts with `import "server-only";`. Lint enforces this
  (`tools/eslint/guardrails.mjs`).
- Never commit real keys. Use the app's `.env.local` (gitignored); `.env.example` lists the
  names.

## Pull requests

- Work on a branch and open a PR; never push to `main`.
- Keep PRs small and about one thing, so they're easy to review and to revert. Split big work
  into several PRs.
- Don't run test suites or seed scripts that write to a remote Supabase project (scouting's
  `test:integration` and `test:e2e`, attend's `db:seed`) unless the user asks. Deploying
  Supabase changes follows each app's own `AGENTS.md`.
