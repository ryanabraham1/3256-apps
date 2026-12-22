// PostHog product analytics. Off until NEXT_PUBLIC_POSTHOG_KEY is set (a public
// project key, safe in the browser). Events go through this site's /ingest
// rewrite (next.config.ts) so ad blockers don't drop them. posthog-js is large, so
// it downloads after the page has loaded instead of holding the page up.
const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;

async function startAnalytics(projectKey: string) {
  try {
    const { default: posthog } = await import("posthog-js");
    posthog.init(projectKey, {
      api_host: "/ingest",
      ui_host: "https://us.posthog.com",
      defaults: "2026-08-30",
    });
  } catch {
    // Offline, or the app was updated since this page opened: go without analytics.
  }
}

if (key) {
  if (document.readyState === "complete") void startAnalytics(key);
  else window.addEventListener("load", () => void startAnalytics(key), { once: true });
}
