# The agent account

A separate account a coding agent uses to check signed-in pages on a local dev server, against
the real data, without anyone signing in for it. Its edits to the database can be undone.

```bash
npm run agent -- setup            # once per Supabase project: makes agent@3256tools.invalid
npm run agent -- dev              # dev server on http://localhost:3001 whose writes are logged
npm run agent -- session          # signs the agent in; prints the session cookies as JSON
npm run agent -- changes          # what it has changed and not undone
npm run agent -- undo --dry-run   # what undo would do
npm run agent -- undo             # put it all back
```

## How it works

- **The account.** `agent@3256tools.invalid` (`.invalid` is a reserved domain, so it can't be a
  real person's), a member named "Agent". The app only lets in accounts with a Google identity,
  so `setup` gives it a stand-in one through `agent_add_google_identity()`, which refuses any
  address that isn't `agent@….invalid`. It signs in with a one-time link the service key makes:
  no password, and no email is sent.
- **Signing in a browser.** `session` prints cookies for `localhost:3001`. Set them in the browser
  (for example with `document.cookie` in the page) and reload.
- **Logged writes.** With `AGENT_SESSION=1` (set by `dev`, ignored in production builds) the
  server's service-role client sends `x-agent-session: agent`. A trigger on every public table
  with a primary key (`agent_log_change()`, attached by `agent_track_tables()`, which `dev`
  re-runs so new tables are covered) saves each row that request writes, before and after, in
  `agent_changes`. Nobody else's writes carry the header, so they're never logged.
- **Undo.** `agent_undo()` goes newest first: deletes rows the agent added, restores rows it
  edited and re-adds rows it deleted (same ids; rows a foreign key holds up are retried after
  the others). A row only goes back while it still looks the way the agent left it. If someone
  changed it since, it's left alone and reported as a conflict, and so are the agent's older
  changes to that row.

## Limits

- Only the dev server started by `npm run agent -- dev` is logged. Use that one, not `npm run dev`.
- Files uploaded to Supabase Storage, and anything sent outside the database (Discord posts,
  Onshape), aren't undone.
- Sign-in, member and access rows the account itself needs (`auth.*`, its `work_access` row and
  member) are made by `setup`, outside the log, and stay.
- Clicks still happen on the team's live data until you undo, so teammates can see them.

Needs migration `supabase/migrations/20261201000000_agent_changes.sql` on the project.
