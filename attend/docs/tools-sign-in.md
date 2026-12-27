# Sign in with 3256 Tools

Attendance has no accounts of its own. Leads sign in with the Google account they use for
3256 Tools, and admins there choose who is a lead. The two apps use different Supabase
projects, so 3256 Tools hands the sign-in across with a short-lived signed token, the same
way it does for scouting.

## How it works

1. "Sign in with 3256 Tools" on `/login` (`startToolsSignIn`, `src/lib/auth.ts`) saves a random
   `state` in an httpOnly cookie and opens
   `<3256 Tools>/attendance/sign-in?return=<this site>/auth/tools&state=…`.
2. 3256 Tools (`3256tools/app/attendance/sign-in/route.ts`) sends anyone signed out through its
   Google login and checks they're an attendance lead. Leads come back to `/auth/tools` with
   `?token=…&state=…`; anyone else with `?error=access&state=…`. It only ever returns to
   `/auth/tools` on an origin listed in its `ATTENDANCE_APP_URL`.
3. `/auth/tools` checks the `state` matches the cookie, which works once, and the token's
   signature, audience and 2-minute expiry (`src/lib/tools-token.ts`). Then it sets this app's
   own session cookie.

The session lasts 12 hours. Lead access is only checked when someone signs in, so a change on
People & access takes effect at that person's next sign-in, at most 12 hours later. To sign
everyone out at once, change `SESSION_SECRET`.

"Sign out" ends the attendance session only. On a shared computer, sign out of 3256 Tools too,
or the next person signs in as you.

## Making someone a lead

3256 Tools → Account menu → Admin (People & access). Next to the person, choose the
roster that opens first for them: a subteam ("Fab attendance") or "All attendance". Every lead can
switch to any roster; "All attendance" leads can also delete past meetings and move members between
subteams. "No attendance" means they aren't a lead. 3256 Tools admins
aren't attendance leads automatically; they choose it for themselves too.

## Setup

1. Apply the 3256 Tools migration `20261227170000_attendance_lead.sql`.
2. Make a random secret, at least 32 characters (e.g. `openssl rand -hex 32`).
3. 3256 Tools (Vercel env): `ATTENDANCE_SIGN_IN_SECRET=<secret>` and
   `ATTENDANCE_APP_URL=<attendance origin>` (comma-separate several).
4. Attendance (Vercel env): the same `ATTENDANCE_SIGN_IN_SECRET`. Set `TOOLS_URL` only if
   3256 Tools isn't at `https://3256tools.vercel.app`.
