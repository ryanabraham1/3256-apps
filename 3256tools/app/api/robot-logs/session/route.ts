import { supabaseAdmin } from "@/lib/supabase";
import { deviceFromRequest } from "@/lib/robot-logs/access";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Who a Mayhem device token belongs to: the device and the teammate who approved it. */
export async function GET(request: Request) {
  const device = await deviceFromRequest(request);
  if (!device) return json({ error: "This device's sign-in is not valid. Sign in again from Mayhem." }, 401);
  let scope = "robot-logs";
  let account: { name: string; email: string } | null = null;
  try {
    // Only devices signed in through /connect/mayhem have an approver (robot-log sign-in migration).
    const { data } = await supabaseAdmin()
      .from("robot_log_devices")
      .select("created_by,created_by_name,dashboard_user_id")
      .eq("id", device.id)
      .maybeSingle();
    if (data?.dashboard_user_id) scope += " dashboards";
    if (data?.created_by) account = { name: data.created_by_name ?? "", email: data.created_by };
  } catch {}
  return json({ device, account, team: "3256", scope });
}

/** Mayhem's Sign out: the token revokes itself. Logs it uploaded stay in the library. */
export async function DELETE(request: Request) {
  const device = await deviceFromRequest(request);
  if (!device) return json({ error: "Already signed out" }, 401);
  try {
    const { error } = await supabaseAdmin()
      .from("robot_log_devices")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", device.id)
      .is("revoked_at", null);
    if (error) return json({ error: "Could not sign out this device." }, 503);
    return json({ revoked: device.id });
  } catch {
    return json({ error: "Log storage is not configured." }, 503);
  }
}
