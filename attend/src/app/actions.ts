"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authenticateLeadCode, createLeadSession, deleteLeadSession, requireLead, scopedGroup } from "@/lib/auth";
import {
  createMember as insertMember,
  deletePractice as removePractice,
  getPractice,
  getOrCreateTodayPractice,
  listMembers,
  savePracticeAttendance,
  seedPracticeAttendance,
  setMemberActive,
  setMemberGroup,
} from "@/lib/db";
import { ATTENDANCE_STATUSES, LEAD_GROUPS, ROSTER_GROUPS, type Member } from "@/lib/types";
import { pacificDateKey } from "@/lib/format";
import { attemptLimiter } from "@/lib/attempts";

export type LoginState = { error: string };

// Everyone at the shop shares one address, so this leaves room for a room full of typos. Each
// server instance counts on its own, which slows guessing down rather than stopping it.
const wrongCodes = attemptLimiter({ max: 30, windowMs: 10 * 60_000 });

export async function login(_: LoginState, formData: FormData): Promise<LoginState> {
  const address = (await headers()).get("x-real-ip") ?? "unknown";
  if (wrongCodes.blocked(address)) {
    return { error: "Too many wrong codes. Wait 10 minutes, then try again." };
  }
  const result = z.object({
    code: z.string().min(1).max(200),
    group: z.union([z.enum(LEAD_GROUPS), z.literal("all")]),
  }).safeParse({ code: formData.get("code"), group: formData.get("group") });
  const session = result.success
    ? authenticateLeadCode(result.data.code, result.data.group === "all" ? null : result.data.group)
    : null;
  if (!session) {
    wrongCodes.fail(address);
    return { error: "That code does not match. Ask a team admin for the current code." };
  }
  await createLeadSession(session);
  redirect("/members");
}

export async function logout() {
  await deleteLeadSession();
  redirect("/login");
}

export async function addMember(formData: FormData) {
  const session = await requireLead();
  const result = z.object({
    name: z.string().trim().min(2).max(80),
    group: z.enum(ROSTER_GROUPS),
    role: z.string().trim().min(2).max(60),
  }).safeParse({
    name: formData.get("name"),
    group: formData.get("group"),
    role: formData.get("role"),
  });
  if (!result.success) throw new Error("Enter a name, subteam, and role.");
  await insertMember({ ...result.data, group: scopedGroup(session) ?? result.data.group });
  revalidatePath("/dashboard");
  revalidatePath("/members");
}

export async function changeMemberStatus(formData: FormData) {
  const session = await requireLead();
  const result = z.object({
    id: z.string().uuid(),
    active: z.enum(["true", "false"]),
  }).safeParse({ id: formData.get("id"), active: formData.get("active") });
  if (!result.success) throw new Error("Invalid member update.");
  const allowedMembers = await listMembers(true, scopedGroup(session));
  if (!allowedMembers.some((member) => member.id === result.data.id)) {
    throw new Error("You can only manage members in your subteam.");
  }
  await setMemberActive(result.data.id, result.data.active === "true");
  revalidatePath("/members");
  revalidatePath("/dashboard");
}

export async function changeMemberGroup(formData: FormData) {
  const session = await requireLead();
  if (session.role !== "admin") {
    throw new Error("Only the all-team admin can reassign members.");
  }

  const result = z.object({
    id: z.string().uuid(),
    group: z.enum(ROSTER_GROUPS),
  }).safeParse({ id: formData.get("id"), group: formData.get("group") });
  if (!result.success) throw new Error("Choose a valid member and group.");

  const members = await listMembers(true);
  if (!members.some((member) => member.id === result.data.id)) {
    throw new Error("That member is not on the roster.");
  }

  await setMemberGroup(result.data.id, result.data.group);
  revalidatePath("/members");
  revalidatePath("/dashboard");
  revalidatePath("/reports");
}

export async function addPractice() {
  const session = await requireLead();
  const members = await listMembers(false, scopedGroup(session));
  const practice = await getOrCreateTodayPractice();
  await seedPracticeAttendance(practice.id, members);
  revalidatePath("/dashboard");
  revalidatePath("/practices");
  revalidatePath("/reports");
  redirect(`/check-in/${practice.id}`);
}

export async function deletePastPractice(formData: FormData) {
  const session = await requireLead();
  if (session.role !== "admin") {
    throw new Error("Only the all-team admin can delete meetings.");
  }

  const result = z.object({ id: z.string().uuid() }).safeParse({ id: formData.get("id") });
  if (!result.success) throw new Error("Invalid meeting.");

  const practice = await getPractice(result.data.id);
  if (!practice) return;
  if (pacificDateKey(practice.starts_at) >= pacificDateKey()) {
    throw new Error("Only past meetings can be deleted.");
  }

  await removePractice(practice.id);
  revalidatePath("/dashboard");
  revalidatePath("/members");
  revalidatePath("/practices");
  revalidatePath("/reports");
}

const attendancePayload = z.array(z.object({
  member_id: z.string().uuid(),
  status: z.enum(ATTENDANCE_STATUSES),
  note: z.string().trim().max(240),
})).min(1);

// Attendance saves don't call revalidatePath: it would re-render the open page inside every
// save's response, and the board already shows the change. The board refreshes the page itself
// once its saves have settled (see attendance-board.tsx).
export async function saveAttendance(practiceId: string, payload: string) {
  const session = await requireLead();
  const id = z.string().uuid().parse(practiceId);
  const entries = parseEntries(payload);
  const members = await listMembers(false, scopedGroup(session));
  assertAllowed(entries, members);
  await savePracticeAttendance(id, entries);
  return { ok: true, savedAt: new Date().toISOString() };
}

export async function saveTodayAttendance(payload: string) {
  const session = await requireLead();
  const entries = parseEntries(payload);
  const [members, practice] = await Promise.all([
    listMembers(false, scopedGroup(session)),
    getOrCreateTodayPractice(),
  ]);
  assertAllowed(entries, members);

  // Everyone not in this save starts as absent (rows that already exist are left alone). The two
  // writes touch different members, so they can run at the same time.
  const saving = new Set(entries.map((entry) => entry.member_id));
  await Promise.all([
    seedPracticeAttendance(practice.id, members.filter((member) => !saving.has(member.id))),
    savePracticeAttendance(practice.id, entries),
  ]);
  return { ok: true, practiceId: practice.id, savedAt: new Date().toISOString() };
}

function parseEntries(payload: string) {
  const entries = attendancePayload.parse(JSON.parse(payload));
  if (new Set(entries.map((entry) => entry.member_id)).size !== entries.length) {
    throw new Error("Duplicate roster entries are not allowed.");
  }
  return entries;
}

function assertAllowed(entries: Array<{ member_id: string }>, members: Member[]) {
  const allowedMemberIds = new Set(members.map((member) => member.id));
  if (entries.some((entry) => !allowedMemberIds.has(entry.member_id))) {
    throw new Error("You can only save attendance for active members in your subteam.");
  }
}
