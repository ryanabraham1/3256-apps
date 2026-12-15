import posthog from 'posthog-js';

/**
 * PostHog product analytics. Off until VITE_POSTHOG_KEY is set (a public project
 * key, safe in the browser). Events go through this site's /ingest rewrite
 * (vercel.json, and the Vite dev proxy) so ad blockers don't drop them. Offline,
 * posthog-js queues events and sends them once the device is back online.
 */
export function initAnalytics(): void {
  const key = import.meta.env.VITE_POSTHOG_KEY;
  if (!key) return;
  posthog.init(key, {
    api_host: '/ingest',
    ui_host: 'https://us.posthog.com',
    defaults: '2026-08-30',
  });
}
