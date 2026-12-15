import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PostHog analytics go through this site so ad blockers don't drop them
  // (src/instrumentation-client.ts). Its API paths end in a slash.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
};

export default nextConfig;
