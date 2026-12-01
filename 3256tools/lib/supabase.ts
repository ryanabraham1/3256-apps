import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let _admin: SupabaseClient | null = null;

/** Service-role client. Server only — never import from a client component. */
export function supabaseAdmin(): SupabaseClient {
  if (_admin) return _admin;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  _admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // `npm run agent -- dev` sets AGENT_SESSION so the database logs this server's writes for
    // `npm run agent -- undo` (docs/agent.md). Never in a production build.
    ...(process.env.AGENT_SESSION === "1" && process.env.NODE_ENV !== "production"
      ? { global: { headers: { "x-agent-session": "agent" } } }
      : {}),
  });
  return _admin;
}
