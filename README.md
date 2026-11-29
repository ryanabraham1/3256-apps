# Team 3256 apps

The WarriorBorgs web apps, in one repo. Each app is its own project with its own `package.json` and lockfile; there is no shared workspace, so nothing about how an app builds changed when it moved here.

| Folder | App | Stack | Was |
| --- | --- | --- | --- |
| `scouting` | Scouting | Vite + React, Supabase | `ryanabraham1/scouting-app` |
| `attend` | Attendance | Next.js, Supabase | `ryanabraham1/attendance-app` |
| `3256tools` | 3256 Tools (battery tracker and team tools) | Next.js, Supabase | `ryanabraham1/3256-Tools` |

Each app's full commit history came across with it, so `git log -- <name>` shows that app's past commits.

## Working on an app

```bash
cd <name>
npm install
npm run dev
```

See the README inside each app folder for its setup and environment variables.

## Deploying on Vercel

Each app is a separate Vercel project pointed at this repo, with **Root Directory** set to its folder (`scouting`, `attend` or `3256tools`). To build only the app that changed, set each project's **Ignored Build Step** to:

```bash
git diff --quiet HEAD^ HEAD -- .
```
