import posthog from "posthog-js";

// PostHog product analytics. Off until NEXT_PUBLIC_POSTHOG_KEY is set (a public
// project key, safe in the browser). Events go through this site's /ingest
// rewrite (next.config.ts) so ad blockers don't drop them.
const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
if (key) {
  posthog.init(key, {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
  });
}
