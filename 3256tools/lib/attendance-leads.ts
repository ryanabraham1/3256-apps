/** Attendance app subteams a person can lead. Same names as LEAD_GROUPS in attend/src/lib/types.ts. */
export const ATTENDANCE_GROUPS = ["Design", "Fab", "Software", "Electrical", "Business"] as const;
/** The roster the attendance app opens to for a lead: a subteam, or everyone. They can switch to any other. */
export type AttendanceLead = (typeof ATTENDANCE_GROUPS)[number] | "all";

export function isAttendanceLead(value: unknown): value is AttendanceLead {
  return value === "all" || ATTENDANCE_GROUPS.some((group) => group === value);
}
