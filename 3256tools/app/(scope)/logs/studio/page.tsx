import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/auth";

/** Opens a team recording in Mayhem Studio (public/studio, see docs/STUDIO.md). Signing in comes first, so the
 * viewer's library and the recording download (both behind /api/robot-logs) work when it opens. */
export default async function StudioPage({ searchParams }: { searchParams: Promise<{ log?: string }> }) {
  const { log } = await searchParams;
  const hash = typeof log === "string" && /^[a-f0-9]{64}$/.test(log) ? log : null;
  if (!(await isAuthed())) redirect(`/login?next=${encodeURIComponent("/logs/studio" + (hash ? "?log=" + hash : ""))}`);
  redirect(`/studio/index.html${hash ? "?log=" + hash : ""}`);
}
