/**
 * PostHog product analytics. Off until VITE_POSTHOG_KEY is set (a public project
 * key, safe in the browser). Events go through this site's /ingest rewrite
 * (vercel.json, and the Vite dev proxy) so ad blockers don't drop them. Offline,
 * posthog-js queues events and sends them once the device is back online.
 *
 * posthog-js is a third of what used to be the entry script, so it downloads after
 * the page has loaded instead of holding up first paint on venue wifi.
 */
export function initAnalytics(): void {
  const key = import.meta.env.VITE_POSTHOG_KEY;
  if (!key) return;
  if (document.readyState === 'complete') void start(key);
  else window.addEventListener('load', () => void start(key), { once: true });
}

async function start(key: string): Promise<void> {
  try {
    const { default: posthog } = await import('posthog-js');
    posthog.init(key, {
      api_host: '/ingest',
      ui_host: 'https://us.posthog.com',
      defaults: '2026-08-30',
    });
  } catch {
    // Offline and not cached, or a deploy replaced the file: go without analytics.
  }
}
