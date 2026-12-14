import type { NextRequest } from "next/server";
import { refreshWorkSession } from "@/lib/work-session";

export async function proxy(request: NextRequest) {
  return refreshWorkSession(request);
}

export const config = {
  matcher: [
    // The binder and Mayhem Studio's scripts, styles, images and field models are public assets.
    // Keep the viewer entry page and all log APIs behind their existing checks.
    "/((?!_next/static|_next/image|manifest.json|icon-.*\\.png|favicon.ico|sw.js|binder(?:/|$)|studio/(?:assets|licenses|ascope)/).*)",
  ],
};
