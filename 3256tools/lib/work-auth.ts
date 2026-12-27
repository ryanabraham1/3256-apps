import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { supabaseAdmin } from "./supabase";
import { WORK_COOKIE_OPTIONS } from "./work-cookie";
import { isAttendanceLead, type AttendanceLead } from "./attendance-leads";
export type WorkRole = "admin" | "member" | "viewer";
export type WorkUser = {
  email: string;
  role: WorkRole;
  memberId: string;
  name: string;
  userId: string;
  /** May open the scouting app's lead dashboard. */
  scoutingLead: boolean;
  /** Set for attendance leads: the roster the attendance app opens to for them. */
  attendanceLead: AttendanceLead | null;
};
export type WorkAccess = {
  email: string;
  role: WorkRole;
  disabled: boolean;
  user_id: string | null;
  member_id: string | null;
  scouting_lead: boolean;
  attendance_lead: AttendanceLead | null;
  /** The member's display name, when they have a member row. */
  name?: string;
};
export async function workAuthClient() {
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: WORK_COOKIE_OPTIONS,
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (values) => {
          try {
            for (const c of values) jar.set(c.name, c.value, {
              ...c.options,
              // Enforce our lifetime at the write boundary; preserve cookie deletion.
              maxAge: c.options.maxAge === 0 ? 0 : WORK_COOKIE_OPTIONS.maxAge,
            });
          } catch {
            /* Proxy refreshes cookies for Server Components. */
          }
        },
      },
    },
  );
}
export const getWorkUser = cache(async (): Promise<WorkUser | null> => {
  const client = await workAuthClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (
    error ||
    !user?.email ||
    !user.email_confirmed_at ||
    !user.identities?.some((i) => i.provider === "google")
  )
    return null;
  // Every page and save waits on this, so the member's name comes back in the same request.
  const { data: access, error: accessError } = await supabaseAdmin()
    .from("work_access")
    .select("*,member:work_items(title,kind)")
    .eq("email", user.email.toLowerCase())
    .eq("user_id", user.id)
    .eq("disabled", false)
    .single();
  if (accessError || !access?.member_id) return null;
  const member = access.member as { title: string; kind: string } | null | undefined;
  return {
    email: user.email,
    role: access.role,
    memberId: access.member_id,
    name: (member?.kind === "member" && member.title) || user.email,
    userId: user.id,
    scoutingLead: access.scouting_lead === true,
    attendanceLead: isAttendanceLead(access.attendance_lead) ? access.attendance_lead : null,
  };
});
/**
 * The signed-in teammate, or a redirect to /login. Every page under app/(app) awaits this before it
 * renders: a layout's redirect doesn't stop the page below it from rendering, or its data from being
 * sent. Fine to await in one Promise.all with the page's reads. Lint checks for it (eslint.config.mjs).
 */
export async function requirePageUser(): Promise<WorkUser> {
  return (await getWorkUser()) ?? redirect("/login");
}
/** What signed-out people are told. The offline queue keeps a change that failed with this. */
export const SIGN_IN_FIRST = "Sign in with Google to access team tools.";
export async function requireWorkUser(write = false, admin = false) {
  const user = await getWorkUser();
  if (!user) throw new Error(SIGN_IN_FIRST);
  if (write && user.role === "viewer")
    throw new Error("Your account has view-only access.");
  if (admin && user.role !== "admin")
    throw new Error("Only workspace admins can manage access and teams.");
  return user;
}
export async function getWorkAccess(): Promise<WorkAccess[]> {
  const user = await requireWorkUser();
  if (user.role !== "admin") return [];
  const { data, error } = await supabaseAdmin()
    .from("work_access")
    .select("email,role,disabled,user_id,member_id,scouting_lead,attendance_lead")
    .order("email");
  if (error) throw error;
  const ids = (data ?? []).map((a) => a.member_id).filter(Boolean) as string[];
  const { data: members } = ids.length
    ? await supabaseAdmin().from("work_items").select("id,title").in("id", ids)
    : { data: [] as { id: string; title: string }[] };
  const names = new Map((members ?? []).map((m) => [m.id, m.title]));
  return (data ?? []).map((a) => {
    const name = a.member_id ? names.get(a.member_id) : undefined;
    return name && name.toLowerCase() !== a.email.toLowerCase() ? { ...a, name } : a;
  });
}
