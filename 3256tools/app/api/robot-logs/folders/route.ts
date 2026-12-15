import { supabaseAdmin } from "@/lib/supabase";
import { organizeAuth, smallJSON } from "@/lib/robot-logs/access";
import { MAX_FOLDER_LENGTH, normalizeFolder } from "@/lib/robot-logs/folders";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Renames a team-log folder, and the folders inside it, on every recording in them:
 * `{ from, to }`. `to: null` deletes the folder: its recordings become unfiled, never deleted.
 * Like moving recordings, a signed-in teammate (same-site) or Mayhem device may do this; the
 * legacy shared upload token may not.
 */
export async function PATCH(request: Request) {
  if (!(await organizeAuth(request)))
    return json({ error: "Team sign-in or a signed-in Mayhem device is required" }, 401);
  let body: Record<string, unknown>;
  try {
    body = await smallJSON(request);
  } catch {
    return json({ error: "Expected the folder to rename, under 8 KB" }, 400);
  }
  let from: string | null, to: string | null;
  try {
    from = normalizeFolder(body.from);
    to = normalizeFolder(body.to);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Invalid folder" }, 400);
  }
  if (!from) return json({ error: "Name the folder to rename" }, 400);
  if (!("to" in body)) return json({ error: "Expected the new name, or null to delete the folder" }, 400);
  try {
    const { data, error } = await supabaseAdmin().rpc("rename_robot_log_folder", { old_name: from, new_name: to });
    // 23514: a folder inside would pass the length limit under the new name.
    if (error?.code === "23514")
      return json({ error: `A folder inside "${from}" would be longer than ${MAX_FOLDER_LENGTH} characters.` }, 400);
    if (error) return json({ error: "Could not rename the folder. Check the robot-log folders migration." }, 503);
    return json({ moved: Number(data ?? 0), from, to });
  } catch {
    return json({ error: "Log storage is not configured." }, 503);
  }
}
