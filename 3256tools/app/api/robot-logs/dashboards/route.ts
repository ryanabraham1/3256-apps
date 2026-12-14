import { getWorkUser } from "@/lib/work-auth";
import { supabaseAdmin } from "@/lib/supabase";
import { hashToken } from "@/lib/robot-logs/access";
import { isDashboard } from "@/lib/robot-logs/dashboard";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const denied = () => json({ error: "Sign in with 3256 Tools to sync dashboards." }, 401);
const unavailable = () => json({ error: "Dashboard storage is unavailable. Your local dashboard is safe." }, 503);
const columns = "id,owner_id,name,shared,revision,updated_at";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

async function account(request: Request) {
  const auth = request.headers.get("authorization");
  if (auth === null) {
    const origin = request.headers.get("origin");
    const url = new URL(request.url);
    if (origin && origin !== `${url.protocol}//${request.headers.get("host") ?? url.host}`) return null;
    return getWorkUser();
  }
  // Only a personal desktop approval may access private dashboards. Upload tokens have no owner.
  if (!/^Bearer mhm_[\w-]{40,100}$/.test(auth)) return null;
  const db = supabaseAdmin();
  const { data: device } = await db.from("robot_log_devices").select("created_by,dashboard_user_id")
    .eq("token_hash", hashToken(auth.slice(7))).eq("kind", "sign-in").is("revoked_at", null).maybeSingle();
  if (!device?.created_by || !device.dashboard_user_id) return null;
  const { data } = await db.from("work_access").select("user_id,role,member_id")
    .eq("email", device.created_by.toLowerCase()).eq("user_id", device.dashboard_user_id).eq("disabled", false).maybeSingle();
  return data?.user_id && data.member_id ? { userId: data.user_id, role: data.role } : null;
}

export async function GET(request: Request) {
  try {
    const user = await account(request);
    if (!user) return denied();
    const { data, error } = await supabaseAdmin().from("studio_dashboards").select(columns)
      .or(`owner_id.eq.${user.userId},shared.eq.true`).order("updated_at", { ascending: false });
    if (error) return unavailable();
    return json({ dashboards: data.map(({ owner_id, ...row }) => ({ ...row, mine: owner_id === user.userId })) });
  } catch { return unavailable(); }
}

async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 200000) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function POST(request: Request) {
  try {
    const user = await account(request);
    if (!user) return denied();
    const body = await readBody(request).catch(() => null);
    if (!body || (body.action !== "create" && (typeof body.id !== "string" || !uuid.test(body.id)))) return json({ error: "Invalid dashboard request." }, 400);
    const db = supabaseAdmin();
    if (body.action === "open") {
      const { data, error } = await db.from("studio_dashboards").select(columns + ",layout").eq("id", body.id)
        .or(`owner_id.eq.${user.userId},shared.eq.true`).maybeSingle();
      if (error) return unavailable();
      if (!data) return json({ error: "Dashboard unavailable or no longer shared." }, 404);
      const { owner_id, ...row } = data as unknown as { owner_id: string; layout: unknown };
      return json({ ...row, mine: owner_id === user.userId });
    }
    if (user.role === "viewer") return json({ error: "Your account has view-only access." }, 403);
    const table = () => db.from("studio_dashboards");
    const layout = body.layout;
    if (body.action === "create" || body.action === "save") {
      if (!isDashboard(layout)) return json({ error: "This dashboard cannot be synced. Check its name and views." }, 400);
    }
    if (body.action === "create") {
      const { data, error } = await table().insert({ name: layout.name, layout, owner_id: user.userId }).select("id,revision").single();
      return error ? unavailable() : json(data, 201);
    }
    if (!Number.isSafeInteger(body.revision) || body.revision < 1) return json({ error: "Missing dashboard revision." }, 400);
    const patch = body.action === "save" ? { layout, name: layout.name }
      : body.action === "share" && typeof body.shared === "boolean" ? { shared: body.shared } : null;
    if (!patch && body.action !== "delete") return json({ error: "Unknown dashboard operation." }, 400);
    const change = patch ? table().update({ ...patch, revision: body.revision + 1, updated_at: new Date().toISOString() }) : table().delete();
    const { data, error } = await change.eq("id", body.id).eq("owner_id", user.userId).eq("revision", body.revision)
      .select("id,revision").maybeSingle();
    if (error) return unavailable();
    return data ? json(data) : json({ error: "The cloud copy changed. Open it separately or save your edits as a new copy." }, 409);
  } catch { return unavailable(); }
}
