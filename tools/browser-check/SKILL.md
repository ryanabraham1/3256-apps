---
name: browser-check
description: Open the app you changed in a real browser and confirm the pages work, with screenshots. Use after any change a user could see (pages, components, styles, routing, data loading), before saying the work is done.
---

# Browser check

Passing tests doesn't prove a page works. This check opens the real app, the way a user
would, and fails on what a user would see as broken. Use the saved script; don't write a new
Playwright script for each change.

## Run it

From the app folder you changed (`attend`, `scouting` or `3256tools`):

```bash
npm run check:browser                  # every page listed in browser-check.json
npm run check:browser -- /sync /my-data # only the pages you touched (faster)
npm run check:browser -- --url https://<deployment>   # a deployed copy instead of the dev server
```

It starts the app's dev server (using that app's `.env.local`), loads each page at desktop
and phone size, and fails on:

- console errors and uncaught exceptions
- same-origin requests that fail or return 4xx/5xx
- a page whose `expect` text from `browser-check.json` never appears
- a page that ends somewhere other than its `expectPath` (used for "signed-out visitors land
  on the sign-in page")

Screenshots and `report.md` go to `.verify/browser/` (gitignored). **Open the screenshots of
the pages you changed and look at them.** The script can't tell that a layout is broken or
that text overlaps.

scouting signs every new browser up as an anonymous Supabase user. Its `browser-check.json` sets
`fakeAnonymousSignUp`, so the check answers that request itself and adds no users to the real
project. The made-up session isn't accepted by the real Supabase, so it can't load data.

First time on a computer: `npx playwright install chromium`. To use a Chromium you already
have, set `BROWSER_CHECK_CHROMIUM=/path/to/chrome`.

## Going deeper than page loads

Each app has a feature map at `docs/feature-map.md`: every page, how to reach it, the
buttons and labels to click, and what a working page looks like. Read it before you click
through a flow, and update it in the same PR when you add, rename or move a page or control.

## Limits

- **Don't sign in.** attend and 3256tools put almost everything behind sign-in. Check those
  pages only as far as the sign-in page, unless the user gives you a way in. Never ask for,
  type or commit a password, code or key.
  For 3256tools, signed-in pages are tested on a local copy with a fake test user:
  `npm run test:e2e` (see `3256tools/e2e/README.md`).
- **Don't change shared data to make a page look full.** The dev server talks to the real
  Supabase project from `.env.local`. Loading pages is fine; pressing buttons that save
  (attendance, rosters, scouting reports, demo mode, the active event) changes live team
  data. Ask the user first.
- New page? Add it to `browser-check.json` and the feature map.
- If the check fails because of something you didn't change, say so in your report rather
  than calling the work verified.
