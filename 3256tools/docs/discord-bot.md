# Discord bot: post project updates from Discord

Teammates post a project update to 3256tools without leaving Discord:

- **`/update project:<pick> text:<update>`**: the project autocompletes from active projects
  (open ones first). The bot's reply is private; the update goes to the updates webhook
  channel (`DISCORD_WEBHOOK_URL`) like one posted on the site, so the team sees it there.
  Both appear as regular Discord messages with a Markdown heading, byline and the original
  formatting. Longer updates are split into consecutive messages at Discord's 2,000-character limit.
- **Right-click a message → Apps → Post to 3256tools**: the easiest way. Write a normal message
  (any formatting, images, files), then post it: the form previews it and only asks for the
  project (the 25 most recently changed active projects). The whole message is posted as
  written, with a "View on Discord" link back to it. It's credited to the message's author
  when their Discord account is linked, otherwise to whoever posted it.
- Attachments (up to 10, 25 MB each) are copied into the private `work-imports` bucket
  (`discord/<sha256>`, `lib/discord-posts.ts`), because Discord's file links expire. Images
  show inline in the update, other files as links; both are served to signed-in users only by
  `/api/work/files/discord-<sha256>`. Only files on Discord's CDN are fetched. Copying can take
  longer than Discord's 3-second limit, so the bot answers "thinking…" and edits in the result.
- While the form is open the message waits in the same bucket (`discord/pending/`); a form
  that's closed without posting leaves that small file behind.
- A message cross-posted with **Post to 3256tools** is **not** sent to the updates webhook:
  it's already in Discord, so it would only repeat. Site updates and `/update` are.
- Discord formatting carries over (`discordToMarkdown` in `lib/discord.ts`): bold, italics,
  strikethrough, code and code blocks, headings, lists, quotes (`>` and `>>>`), links and line
  breaks. Mentions become `@name`, channels a link, custom emoji `:name:`, timestamps a UTC
  date. Underline, spoilers and `-#` subtext have no equivalent on the site and keep just their
  text.
- **`/task title [project] [assignee] [priority] [details]`**: creates a task (status Todo, in
  the project's team, else the first team). The assignee is a Discord user with a linked account.
- **Right-click a message → Apps → Make a task**: a form with the title (the message's first
  line), an optional project, an optional assignee and the details (the whole message, with a
  link back to it).
- **`/blocked task [reason]`**: marks a task blocked with a reason; without a reason it clears
  it. The task list suggests your own open tasks first.
- **`/mytasks`**: your open tasks, most urgent first (first 15, with a link to the rest).
- **`/robot-issue title severity [area] [match] [details]`**: logs an open issue on the pit
  issues list, in the active event.
- **`/battery`**: lists batteries by state. **`/battery battery:<name>`** shows one;
  adding **`state:`** moves it (same side effects as the battery page: charge events, cycle
  count). Viewers can look but not change.
- **`/link`**: replies (only to you) with a 15-minute link. Open it, sign in to 3256tools,
  click **Link account**. Your Discord account then posts as you. `/discord/link` also has
  **Unlink Discord**.

Every reply is private to whoever used the command. Only linked accounts with edit access can
change anything; viewers can use `/mytasks` and look at `/battery`. Unlinked Discord users get
a "link your account first" reply and see no project, task or battery names. Disabling
someone's workspace access also stops the bot posting for them.

## Automatic posts

`lib/discord-notify.ts`. Each goes to its own webhook if set, else to `DISCORD_WEBHOOK_URL`;
none set means no post. Links point at the production domain.

- **Task assigned** (`DISCORD_TASKS_WEBHOOK_URL`): when someone is given a task, on the site
  or with `/task`/Make a task, the bot pings them, e.g. "@Sam you were assigned WB-12 Mount
  the camera". No ping when you assign yourself, or when the assignee hasn't linked Discord.
- **@mentioned** (`DISCORD_TASKS_WEBHOOK_URL`): a site comment or update that mentions someone
  as `@Their Name` (as the site's inbox matches it) pings them with a quote of it.
- **Robot issue** (`DISCORD_PIT_WEBHOOK_URL`): every new open pit issue, from the site or
  `/robot-issue`, as an embed coloured by severity.

## How it works

Discord sends each command as a signed HTTP request to `/api/discord`
(`app/api/discord/route.ts`), so nothing has to stay running: it's a normal Vercel route.
The route checks Discord's Ed25519 signature (`lib/discord.ts`) and rejects anything
unsigned or older than 5 minutes. The proxy lets this one API route through without a
browser session (`lib/work-session.ts`).

- `lib/discord.ts`: signatures, link tokens, command definitions, modal/reply shapes (unit tests in
  `tests/discord.test.mjs`).
- `lib/discord-server.ts`: database lookups and saves (linked member, projects, updates, tasks,
  robot issues, batteries). Tasks go through `mutate_work_authenticated`, the same database
  function the site's saves use; batteries through `lib/battery-state.ts`, shared with the
  battery pages.
- `lib/discord-posts.ts`: the message waiting while its form is open, attachment copies, and
  editing a deferred reply.
- `app/discord/link/page.tsx` + `app/discord-actions.ts`: the link page.
- `work_access.discord_id` (migration `20261207170000_work_discord_link.sql`) stores the link.
- Link tokens are HMAC-signed with a key derived from `SUPABASE_SERVICE_ROLE_KEY`.
- End-to-end: `e2e/discord.test.mjs` signs fake Discord requests with a throwaway key.

## Setup (once)

1. Apply the migration to the Supabase project.
2. https://discord.com/developers/applications → **New Application** (e.g. "3256Tools").
3. **General Information**: copy the **Application ID** and **Public Key**.
4. In Vercel (3256tools project → Settings → Environment Variables, Production) add
   `DISCORD_PUBLIC_KEY` = the public key, and redeploy.
5. Back on **General Information**, set **Interactions Endpoint URL** to
   `https://<your 3256tools domain>/api/discord` and save. Discord tests it immediately; the
   save fails if the deploy with `DISCORD_PUBLIC_KEY` isn't live yet.
6. **Bot** → **Reset Token**, copy the token. It's only needed to register commands (next
   step), not by the deployed app; keep it in `.env.local`, never in Vercel or git.
7. Register the commands from `3256tools/`, with `DISCORD_APPLICATION_ID` and
   `DISCORD_BOT_TOKEN` in `.env.local`:

   ```bash
   npm run discord:commands
   ```

   Run it again whenever `DISCORD_COMMANDS` in `lib/discord.ts` changes.
8. **Installation**: under Guild Install, scopes `applications.commands` (the bot needs no
   permissions: it never reads channels or sends messages, it only answers commands).
   Open the install link and add it to the team server.
9. Everyone runs `/link` once.

To limit who can use the commands, use the server's **Settings → Integrations → 3256Tools**
(per role or channel). The bot also refuses anyone who isn't linked.
