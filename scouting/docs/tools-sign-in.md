# Sign in with 3256 Tools

Scouting has no accounts of its own. People sign in with the Google account they use for
3256 Tools, and admins choose scouting leads there. The two apps use different Supabase
projects, so they hand the sign-in across with a short-lived signed token.

## How it works

1. A device that hasn't signed in sees the sign-in wall (`src/auth/SignInWall.tsx`).
   "Sign in with 3256 Tools" (`beginToolsSignIn`, `src/auth/toolsSignIn.ts`) saves a random
   `state` on the device and opens
   `<3256 Tools>/scouting/sign-in?return=<this site>/auth/tools&state=…`.
2. 3256 Tools (`3256tools/app/scouting/sign-in/route.ts`) sends anyone signed out through its
   Google login, checks they're on the team, and redirects back to `/auth/tools` with
   `#token=…&state=…`. The token is HMAC-SHA256 signed with the shared secret, says who the
   person is (their 3256 Tools member name) and whether they're a scouting lead, works for
   2 minutes, and is in the URL fragment so it never reaches a server log. It only ever
   returns to `/auth/tools` on an origin listed in `SCOUTING_APP_URL`.
3. `/auth/tools` (`src/auth/ToolsSignInScreen.tsx`) checks the `state` matches and posts the token,
   with the device's anonymous session, to the `tools-sign-in` Edge Function. That checks the
   signature (`supabase/functions/_shared/toolsSignInToken.ts`) and calls
   `complete_tools_sign_in`, which uses the token up (`tools_sign_in_token`), adds the name to
   the roster if needed, and records it for this device (`scout_sign_in`).
4. The device remembers `{ name, lead }` in `localStorage['tools_sign_in']`. From then on it
   works offline like before: `select_scouter` binds that name to the active event (falling
   back to the cached identity offline), and reports save locally and sync later.

`select_scouter` refuses any name other than the one the device signed in as. The Lead
Dashboard opens only when the sign-in says `lead: true`. The account button at the top right of
every main screen (`src/components/AccountMenu.tsx`) shows who is signed in and their role; its "Sign out"
clears the device's sign-in so the next person signs in with their own account; signing in
again needs the internet, so it asks first when offline.

An app update reloads open pages. If that cancels a trip to 3256 Tools that just started,
`resumeToolsSignIn` carries on with it after the reload, and updates wait while `/auth/tools`
is finishing a sign-in.

Lead access is checked when someone signs in. After an admin turns **Scouting lead** on or off,
that person signs in again ("Sign in again" on the dashboard) for it to take effect.

## What the server refuses

Until a device's auth.uid is in `scout_sign_in`, the server refuses it everywhere
(`20261227200000_require_tools_sign_in.sql`):

- **Tables and RPCs:** `require_sign_in` runs before every Data API request (`authenticator`'s
  `pgrst.db_pre_request`) and answers HTTP 401 with code `PT401`. It is an error, not an empty
  result, so devices never replace their offline copy with nothing.
- **Realtime and Storage:** restrictive `require_tools_sign_in` policies. Board images are in a
  private bucket and shown through signed URLs; Ryan's Board uses private channels.
- **Edge Functions:** `requireSignIn` (`supabase/functions/_shared/requireSignIn.ts`). The
  webhooks and `autoscout-worker` check their own secrets instead.

If a device thinks it is signed in and the server disagrees (`details: not_signed_in`), the app
shows the sign-in wall again once nobody is mid-match or mid-pit (`src/auth/serverSignIn.ts`).
Reports stay queued on the device and send after the sign-in. `details: no_session` means the
request had no session, usually bad wifi, and is just retried.

## What only leads can do

`20261227220000_require_scouting_lead.sql` makes the server check `scout_sign_in.is_lead` for
everything the Lead Dashboard changes, answering HTTP 403 with code `PT403`:

- **RPCs:** events, assignments, roster, team notes, strategy whiteboards, Ryan's Board and
  Auto-Scout jobs start with `require_lead`.
- **Tables:** picklist writes and roster deletes have restrictive `require_lead_*` policies.
- **Realtime and Storage:** Ryan's Board channels, and uploading board images.
- **Edge Functions:** `import-event`, `seed-demo` and `discord-post` use `requireLead`.

Scouts can still read all of it, and match reports, pit reports, photos and QR transfer need only
a sign-in. If a lead's edits were still waiting to send when a scout signed in on the same device,
they stay on the device and send the next time a lead signs in.

To undo the Data API sign-in check in an emergency:
`alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`
(the RLS policies still apply).

## Setup

1. Make a random secret, at least 32 characters (e.g. `openssl rand -hex 32`).
2. 3256 Tools (Vercel env): `SCOUTING_SIGN_IN_SECRET=<secret>` and
   `SCOUTING_APP_URL=<scouting origin>` (comma-separate several, e.g. add
   `http://localhost:5173` for local work). Apply its migration
   `20261208170000_scouting_lead.sql`.
3. Scouting: `npx supabase secrets set TOOLS_SIGN_IN_SECRET=<secret>`, push migration
   `20261207234738_tools_sign_in.sql` and deploy the `tools-sign-in` function. Set
   `VITE_TOOLS_URL` (Vercel env) if 3256 Tools isn't at `https://3256tools.vercel.app`.
4. Last, after both frontends are live and a sign-in works: push
   `20261208170100_select_scouter_requires_tools_sign_in.sql`, which makes `select_scouter`
   refuse names a device didn't sign in as.

## Accounts come only from 3256 Tools

Migration `20261208200000_tools_only_accounts.sql` removed the name-picker accounts: roster
names nobody had signed in with, empty `scout` rows, and every device still bound to a picked
name. `scout` rows that hold reports or assignments were kept so past events still show who
scouted what. The browser can no longer add roster names; only `complete_tools_sign_in` does,
when someone signs in. Leads can still hide or delete names in the Scouters panel.

On each device, the first start of this build clears the old picked name and cached scout
identities (`src/auth/clearPickerAccounts.ts`) and keeps the 3256 Tools sign-in and all saved
reports. Devices still on an older build pick up the new one through the normal update check
(on launch and hourly) and reload automatically once they're online and not in the middle of
entering data.
