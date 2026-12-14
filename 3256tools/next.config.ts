import type { NextConfig } from "next";
import { KEEP_PAGES_SECONDS } from "./lib/refresh-scope";

const nextConfig: NextConfig = {
  // Going back to a page you were just on shows it at once, without asking the server again.
  // components/realtime.tsx re-reads a kept page when the database says its data has changed.
  experimental: { staleTimes: { dynamic: KEEP_PAGES_SECONDS } },
  // The page that approves Mayhem's sign-in must never be framed (clickjacking an Approve click).
  async headers() {
    return [
      {
        source: "/connect/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return [{ source: "/advantagescope/assets", destination: "/advantagescope/asset-index.json" }];
  },
  // The battery app moved under /battery when fab stock was added; keep old
  // bookmarks and home-screen shortcuts working. `/` itself picks the last-used
  // app (app/(app)/page.tsx).
  async redirects() {
    return [
      { source: "/batteries", destination: "/battery/batteries", permanent: false },
      { source: "/batteries/:path*", destination: "/battery/batteries/:path*", permanent: false },
      { source: "/log", destination: "/battery/log", permanent: false },
      { source: "/comp", destination: "/battery/comp", permanent: false },
      { source: "/settings", destination: "/battery/settings", permanent: false },
      // Parts merged into the fab tracker
      { source: "/parts", destination: "/tracker/board", permanent: false },
      { source: "/parts/:path*", destination: "/tracker/:path*", permanent: false },
    ];
  },
};

export default nextConfig;
