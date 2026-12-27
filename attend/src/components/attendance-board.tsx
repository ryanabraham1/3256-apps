"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import { Check, Clock3, MessageSquareText, ShieldCheck, UserX } from "lucide-react";
import { saveAttendance, saveTodayAttendance } from "@/app/actions";
import { entryFor, newBoard, withResult, withServerRows, withTaps } from "@/lib/board";
import { rosterParam } from "@/lib/roster";
import type { AttendanceEntry, AttendanceStatus, LeadGroup, Member } from "@/lib/types";

const options: Array<{ value: AttendanceStatus; label: string; icon: typeof Check }> = [
  { value: "present", label: "Here", icon: Check },
  { value: "late", label: "Late", icon: Clock3 },
  { value: "excused", label: "Excused", icon: ShieldCheck },
  { value: "absent", label: "Absent", icon: UserX },
];

/** How often an open board checks for other leads' taps, and for a new day. */
const REFRESH_MS = 5 * 60_000;

export function AttendanceBoard({ practiceId, members, existing, group, todayMode = false }: {
  practiceId?: string;
  members: Member[];
  existing: AttendanceEntry[];
  /** The subteam on this board; none is the whole team. */
  group?: LeadGroup;
  todayMode?: boolean;
}) {
  const memberNames = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const [board, setBoard] = useState(() => newBoard(existing));
  // New rows arrive when the page refreshes: another lead's taps, a changed roster, a new day.
  if (board.server !== existing) setBoard(withServerRows(board, existing));
  // Notes being typed, kept until they're saved.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  // Taps show at once and save in the background, one request at a time. Changes made while a
  // request is out wait here (the latest per member) and all go in the next request, so nothing
  // on the board is ever disabled.
  const queue = useRef(new Map<string, AttendanceEntry>());
  const flushing = useRef(false);
  const lastMessages = useRef({ saved: "", failed: "" });
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && navigator.onLine && !flushing.current) router.refresh();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  const entries = new Map(members.map((member) => [member.id, entryFor(board, member.id)]));
  const begun = board.started || existing.length > 0;
  const unmarked = [...entries.values()].filter((entry) => entry.status === "unmarked").length;
  const here = [...entries.values()].filter((entry) => entry.status === "present" || entry.status === "late").length;
  const noteFor = (memberId: string) => drafts[memberId] ?? entries.get(memberId)!.note;

  async function persist(rows: AttendanceEntry[]) {
    if (todayMode) {
      await saveTodayAttendance(JSON.stringify(rows), rosterParam(group));
      return;
    }
    if (!practiceId) throw new Error("No meeting selected.");
    await saveAttendance(practiceId, JSON.stringify(rows));
  }

  function save(rows: AttendanceEntry[], savedMessage: string, failedMessage: string) {
    for (const row of rows) queue.current.set(row.member_id, row);
    // The first save of today's meeting also marks everyone else absent on the server.
    setBoard((current) => withTaps(current, rows, todayMode && !begun));
    lastMessages.current = { saved: savedMessage, failed: failedMessage };
    void flush();
  }

  async function flush() {
    if (flushing.current) return;
    flushing.current = true;
    setSaving(true);
    clearTimeout(refreshTimer.current);
    let saved = false;
    while (queue.current.size) {
      const batch = [...queue.current.values()];
      queue.current = new Map();
      try {
        await persist(batch);
        saved = true;
        setBoard((current) => withResult(current, batch, true));
        // A note typed further since this save went out is still a draft.
        setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id, text]) =>
          !batch.some((row) => row.member_id === id && row.note === text.trim()))));
        if (!queue.current.size) setMessage(lastMessages.current.saved);
      } catch (error) {
        // Goes back to what the server has, except for members with a newer change still waiting.
        setBoard((current) => withResult(current, batch, false));
        setMessage(unstable_isUnrecognizedActionError(error)
          ? "Not saved: the app was updated. Reload this page, then try again."
          : lastMessages.current.failed);
      }
    }
    flushing.current = false;
    setSaving(false);
    // Bring the rest of the page (the tally in the header) up to date once the taps stop. Not after
    // a failure: refreshing without a connection would replace the board with a browser error.
    if (saved) refreshTimer.current = setTimeout(() => router.refresh(), 1500);
  }

  function updateStatus(memberId: string, status: AttendanceStatus) {
    if (entries.get(memberId)!.status === status) return;
    const memberName = memberNames.get(memberId) ?? "Attendance";
    const label = options.find((option) => option.value === status)?.label.toLowerCase() ?? "saved";
    save(
      [{ member_id: memberId, status, note: noteFor(memberId).trim() }],
      todayMode && !begun ? `Meeting started · ${memberName} marked ${label}` : `${memberName} saved`,
      `${memberName} was not saved. Tap again to retry.`,
    );
  }

  function markEveryonePresent() {
    save(
      members.map((member) => ({ member_id: member.id, status: "present", note: noteFor(member.id).trim() })),
      todayMode && !begun ? "Meeting started · everyone is here" : "Everyone is marked here",
      "The roster was not saved. Try again.",
    );
  }

  function saveNote(memberId: string) {
    const entry = entries.get(memberId)!;
    const note = noteFor(memberId).trim();
    // Leaving a note as it was must not send this board's status, which another lead may have changed.
    if (note === entry.note) {
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== memberId)));
      return;
    }
    if (entry.status === "unmarked") {
      setMessage("Choose a status before adding a note.");
      return;
    }
    const memberName = memberNames.get(memberId) ?? "Note";
    save(
      [{ member_id: memberId, status: entry.status, note }],
      `${memberName} saved`,
      `${memberName}'s note was not saved. Try again.`,
    );
  }

  return (
    <div className="attendance-board">
      <div className="board-toolbar">
        <div className="board-progress"><strong>{here}</strong><span>here<small>{unmarked ? `${unmarked} not marked` : "roster complete"}</small></span></div>
        <button type="button" className="button button-secondary" onClick={markEveryonePresent} disabled={!members.length}><Check size={17} />Everyone is here</button>
        <span className={unmarked ? "save-note warning" : "save-note"} aria-live="polite">{saving ? "Saving…" : message || (begun ? "Changes save automatically" : "Tap Here to start today’s meeting")}</span>
      </div>
      <div className="roster-list">
        {members.map((member) => (
          <section className={`roster-row status-${entries.get(member.id)!.status}`} key={member.id}>
            <div className="member-cell">
              <span className="member-avatar">{member.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>
              <span><strong>{member.name}</strong><small>{member.group_name} · {member.role}</small></span>
            </div>
            <div className="status-options" role="group" aria-label={`Attendance for ${member.name}`}>
              {options.map(({ value, label, icon: Icon }) => (
                <button type="button" key={value} aria-pressed={entries.get(member.id)!.status === value} className={entries.get(member.id)!.status === value ? `selected ${value}` : value} onClick={() => updateStatus(member.id, value)}>
                  <Icon size={15} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
            <details className="note-disclosure">
              <summary><MessageSquareText size={15} />{noteFor(member.id) ? "Edit note" : "Note"}</summary>
              <input className="note-input" aria-label={`Note for ${member.name}`} placeholder="Optional note" maxLength={240} value={noteFor(member.id)}
                onChange={(event) => setDrafts((current) => ({ ...current, [member.id]: event.target.value }))}
                onBlur={() => saveNote(member.id)} />
            </details>
          </section>
        ))}
      </div>
    </div>
  );
}
