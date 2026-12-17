import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/auth";

/** Opens Mayhem Studio (public/studio, see docs/STUDIO.md) with a team recording (?log=<sha256>) and/or a shared
 * Studio dashboard (?dashboard=<id>), the link Studio's "Copy link to this view" makes. Signing in comes first, so
 * the viewer's library, the recording download and the dashboard (all behind /api/robot-logs) work when it opens. */
export default async function StudioPage({ searchParams }: { searchParams: Promise<{ log?: string; dashboard?: string }> }) {
  const { log, dashboard } = await searchParams;
  const query = new URLSearchParams();
  if (typeof log === "string" && /^[a-f0-9]{64}$/.test(log)) query.set("log", log);
  if (typeof dashboard === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(dashboard)) query.set("dashboard", dashboard);
  const search = query.size ? `?${query}` : "";
  if (!(await isAuthed())) redirect(`/login?next=${encodeURIComponent("/logs/studio" + search)}`);
  redirect(`/studio/index.html${search}`);
}
