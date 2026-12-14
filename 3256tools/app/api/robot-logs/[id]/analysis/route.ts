import { supabaseAdmin } from "@/lib/supabase";
import { readAuth, smallJSON, validHash } from "@/lib/robot-logs/access";
import { MAX_SUMMARY_BYTES, SHARED_VERSION, validSummary, verdictOf } from "@/lib/robot-logs/shared";
export const runtime = "nodejs";
const json = (body: unknown, status = 200, cache = "private, no-store") =>
  Response.json(body, { status, headers: { "Cache-Control": cache } });
const unauthorized = () => json({ error: "Team sign-in or a device token is required" }, 401);

/** The team's saved analysis of a library log, for this analysis version. 404 when nobody has saved one yet
 * (the caller then reads the log itself and POSTs its summary). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await readAuth(request))) return unauthorized();
  const { id } = await params;
  if (!validHash(id)) return json({ error: "Invalid recording ID" }, 400);
  const version = new URL(request.url).searchParams.get("v");
  if (version !== SHARED_VERSION) return json({ error: "This page is out of date. Reload it." }, 409);
  try {
    const { data, error } = await supabaseAdmin()
      .from("robot_log_analyses")
      .select("summary")
      .eq("sha256", id)
      .eq("version", version)
      .maybeSingle();
    if (error) return json({ error: "Shared analyses are unavailable" }, 503);
    if (!data) return json({ error: "No shared analysis yet" }, 404);
    // A (log, version) summary never changes, so the browser may keep it and skip the next request.
    return json({ summary: data.summary }, 200, "private, max-age=86400, immutable");
  } catch {
    return json({ error: "Shared analyses are unavailable" }, 503);
  }
}

/** Saves a summary of a library log made by the page that read it. The first one saved for a version stays. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await readAuth(request))) return unauthorized();
  const { id } = await params;
  if (!validHash(id)) return json({ error: "Invalid recording ID" }, 400);
  let summary: Record<string, unknown>;
  try {
    summary = await smallJSON(request, MAX_SUMMARY_BYTES);
  } catch {
    return json({ error: `Expected an analysis summary under ${MAX_SUMMARY_BYTES / 1024} KB` }, 400);
  }
  if (!validSummary(summary)) return json({ error: "Expected an analysis summary from this version of the page" }, 400);
  try {
    const db = supabaseAdmin();
    const { data: log } = await db.from("robot_logs").select("sha256").eq("sha256", id).eq("status", "ready").maybeSingle();
    if (!log) return json({ error: "Recording not found" }, 404);
    const verdict = verdictOf(summary);
    const { error } = await db.from("robot_log_analyses").upsert(
      {
        sha256: id,
        version: SHARED_VERSION,
        errors: verdict.errors,
        warnings: verdict.warnings,
        min_voltage: verdict.minVoltage ?? null,
        duration: verdict.duration,
        summary,
      },
      { onConflict: "sha256,version", ignoreDuplicates: true },
    );
    if (error) return json({ error: "Could not save the analysis" }, 503);
    return json({ saved: true });
  } catch {
    return json({ error: "Shared analyses are unavailable" }, 503);
  }
}
