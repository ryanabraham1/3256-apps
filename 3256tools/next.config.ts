import type { NextConfig } from "next";
import { KEEP_PAGES_SECONDS } from "./lib/refresh-scope";

const nextConfig: NextConfig = {
  // Going back to a page you were just on shows it at once, without asking the server again.
  // components/realtime.tsx re-reads a kept page when the database says its data has changed.
  experimental: { staleTimes: { dynamic: KEEP_PAGES_SECONDS } },
  // Mayhem Studio's build (public/studio) names its files by content, so browsers keep them for good.
  async headers() {
    return [
      { source: "/studio/assets/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      // Season field models (public/studio/ascope): their folder names carry AdvantageScope's version.
      { source: "/studio/ascope/:name/:file", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
    ];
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
      // AdvantageScope Lite was replaced by Mayhem Studio; old "Open in AdvantageScope" links keep working.
      { source: "/logs/advantagescope", destination: "/logs/studio", permanent: false },
    ];
  },
};

export default nextConfig;
