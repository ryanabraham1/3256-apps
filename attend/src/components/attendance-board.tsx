"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clock3, MessageSquareText, ShieldCheck, UserX } from "lucide-react";
import { saveAttendance, saveTodayAttendance } from "@/app/actions";
import type { AttendanceEntry, AttendanceStatus, Member } from "@/lib/types";

const options: Array<{ value: AttendanceStatus; label: string; icon: typeof Check }> = [
  { value: "present", label: "Here", icon: Check },
  { value: "late", label: "Late", icon: Clock3 },
  { value: "excused", label: "Excused", icon: ShieldCheck },
  { value: "absent", label: "Absent", icon: UserX },
];

type Status = AttendanceStatus | "unmarked";
type EntryState = Record<string, { status: Status; note: string }>;
type SaveEntry = { member_id: string; status: AttendanceStatus; note: string };

export function AttendanceBoard({ practiceId, members, existing, todayMode = false }: {
  practiceId?: string;
  members: Member[];
  existing: AttendanceEntry[];
  todayMode?: boolean;
}) {
  const memberNames = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);
  const [activePracticeId, setActivePracticeId] = useState(practiceId);
  const [initialized, setInitialized] = useState(existing.length > 0);
  const [entries, setEntries] = useState<EntryState>(() => {
    const savedByMember = new Map(existing.map((entry) => [entry.member_id, entry]));
    return Object.fromEntries(members.map((member) => {
      const saved = savedByMember.get(member.id);
      return [member.id, { status: saved?.status ?? "unmarked", note: saved?.note ?? "" }];
    })) as EntryState;
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(existing.length ? "Changes save automatically" : "Tap Here to start today’s meeting");
  const router = useRouter();
  // Taps show at once and save in the background, one request at a time. Changes made while a
  // request is out wait here (the latest per member) and all go in the next request, so nothing
  // on the board is ever disabled.
  const queue = useRef(new Map<string, SaveEntry>());
  const flushing = useRef(false);
  // What the server is known to hold, to go back to if a save fails.
  const confirmed = useRef<{ started: boolean; status: Record<string, Status> }>(null);
  confirmed.current ??= {
    started: existing.length > 0,
    status: Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, entry.status])),
  };
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  const unmarked = Object.values(entries).filter((entry) => entry.status === "unmarked").length;
  const here = Object.values(entries).filter((entry) => entry.status === "present" || entry.status === "late").length;

  async function persist(rows: SaveEntry[]) {
    if (todayMode) {
      const result = await saveTodayAttendance(JSON.stringify(rows));
      setActivePracticeId(result.practiceId);
      return;
    }
    if (!activePracticeId) throw new Error("No meeting selected.");
    await saveAttendance(activePracticeId, JSON.stringify(rows));
  }

  function save(rows: SaveEntry[], savedMessage: string, failedMessage: string) {
    for (const row of rows) queue.current.set(row.member_id, row);
    lastMessages.current = { saved: savedMessage, failed: failedMessage };
    void flush();
  }
  const lastMessages = useRef({ saved: "", failed: "" });

  async function flush() {
    if (flushing.current) return;
    flushing.current = true;
    setSaving(true);
    clearTimeout(refreshTimer.current);
    const known = confirmed.current!;
    while (queue.current.size) {
      const batch = [...queue.current.values()];
      queue.current = new Map();
      try {
        await persist(batch);
        // The first save of today's meeting also marks everyone else absent on the server.
        if (todayMode && !known.started) {
          for (const id of Object.keys(known.status)) if (known.status[id] === "unmarked") known.status[id] = "absent";
        }
        known.started = true;
        for (const row of batch) known.status[row.member_id] = row.status;
        if (!queue.current.size) setMessage(lastMessages.current.saved);
      } catch {
        // Put back what the server has, except for members with a newer change still waiting.
        const waiting = queue.current;
        setEntries((current) => Object.fromEntries(Object.entries(current).map(([id, entry]) => [
          id, waiting.has(id) ? entry : { ...entry, status: known.status[id] },
        ])) as EntryState);
        setInitialized(known.started || waiting.size > 0);
        setMessage(lastMessages.current.failed);
      }
    }
    flushing.current = false;
    setSaving(false);
    // Bring the rest of the page (the tally in the header) up to date once the taps stop.
    refreshTimer.current = setTimeout(() => router.refresh(), 1500);
  }

  function updateStatus(memberId: string, status: AttendanceStatus) {
    if (entries[memberId].status === status) return;
    const firstSave = todayMode && !initialized;
    const next = firstSave
      ? Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, {
          ...entry,
          status: id === memberId ? status : entry.status === "unmarked" ? "absent" : entry.status,
        }])) as EntryState
      : { ...entries, [memberId]: { ...entries[memberId], status } };
    const memberName = memberNames.get(memberId) ?? "Attendance";
    setEntries(next);
    if (firstSave) setInitialized(true);
    const label = options.find((option) => option.value === status)?.label.toLowerCase() ?? "saved";
    save(
      [{ member_id: memberId, status, note: next[memberId].note }],
      firstSave ? `Meeting started · ${memberName} marked ${label}` : `${memberName} saved`,
      `${memberName} was not saved. Tap again to retry.`,
    );
  }

  function markEveryonePresent() {
    const firstSave = todayMode && !initialized;
    const next = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, { ...entry, status: "present" }])) as EntryState;
    setEntries(next);
    setInitialized(true);
    save(
      members.map((member) => ({ member_id: member.id, status: "present", note: next[member.id].note })),
      firstSave ? "Meeting started · everyone is here" : "Everyone is marked here",
      "The roster was not saved. Try again.",
    );
  }

  function saveNote(memberId: string) {
    const entry = entries[memberId];
    if (entry.status === "unmarked") {
      if (entry.note) setMessage("Choose a status before adding a note.");
      return;
    }
    const memberName = memberNames.get(memberId) ?? "Note";
    save(
      [{ member_id: memberId, status: entry.status, note: entry.note }],
      `${memberName} saved`,
      `${memberName}'s note was not saved. Try again.`,
    );
  }

  return (
    <div className="attendance-board">
      <div className="board-toolbar">
        <div className="board-progress"><strong>{here}</strong><span>here<small>{unmarked ? `${unmarked} not marked` : "roster complete"}</small></span></div>
        <button type="button" className="button button-secondary" onClick={markEveryonePresent} disabled={!members.length}><Check size={17} />Everyone is here</button>
        <span className={unmarked ? "save-note warning" : "save-note"} aria-live="polite">{saving ? "Saving…" : message}</span>
      </div>
      <div className="roster-list">
        {members.map((member) => (
          <section className={`roster-row status-${entries[member.id].status}`} key={member.id}>
            <div className="member-cell">
              <span className="member-avatar">{member.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>
              <span><strong>{member.name}</strong><small>{member.group_name} · {member.role}</small></span>
            </div>
            <div className="status-options" role="group" aria-label={`Attendance for ${member.name}`}>
              {options.map(({ value, label, icon: Icon }) => (
                <button type="button" key={value} aria-pressed={entries[member.id].status === value} className={entries[member.id].status === value ? `selected ${value}` : value} onClick={() => updateStatus(member.id, value)}>
                  <Icon size={15} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
            <details className="note-disclosure">
              <summary><MessageSquareText size={15} />{entries[member.id].note ? "Edit note" : "Note"}</summary>
              <input className="note-input" aria-label={`Note for ${member.name}`} placeholder="Optional note" value={entries[member.id].note}
                onChange={(event) => setEntries((current) => ({ ...current, [member.id]: { ...current[member.id], note: event.target.value } }))}
                onBlur={() => saveNote(member.id)} />
            </details>
          </section>
        ))}
      </div>
    </div>
  );
}
