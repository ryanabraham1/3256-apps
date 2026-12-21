import type { AttendanceEntry, AttendanceStatus } from "@/lib/types";

/** What the check-in board shows: the server's rows, then this device's changes on top. */
export type BoardState = {
  /** The server's rows this state was last brought up to date with. */
  server: AttendanceEntry[];
  /** Saved from this device since those rows were read. */
  saved: Record<string, AttendanceEntry>;
  /** Tapped here, not saved yet. */
  pending: Record<string, AttendanceEntry>;
  /** This device started today's meeting, which marks everyone else absent on the server. */
  started: boolean;
};

export type BoardEntry = { status: AttendanceStatus | "unmarked"; note: string };

export function newBoard(server: AttendanceEntry[]): BoardState {
  return { server, saved: {}, pending: {}, started: false };
}

/** Fresh rows replace everything except changes that are still on their way to the server. */
export function withServerRows(state: BoardState, server: AttendanceEntry[]): BoardState {
  const waiting = Object.keys(state.pending).length > 0;
  return { server, saved: {}, pending: state.pending, started: state.started && waiting && !server.length };
}

export function withTaps(state: BoardState, rows: AttendanceEntry[], starts: boolean): BoardState {
  return { ...state, pending: { ...state.pending, ...byMember(rows) }, started: state.started || starts };
}

/** A save finished. A member with a newer tap still waiting keeps that tap. */
export function withResult(state: BoardState, rows: AttendanceEntry[], ok: boolean): BoardState {
  const settled = new Set(rows);
  const pending = Object.fromEntries(Object.entries(state.pending).filter(([, row]) => !settled.has(row)));
  const saved = ok ? { ...state.saved, ...byMember(rows) } : state.saved;
  return {
    ...state,
    pending,
    saved,
    started: state.started && (ok || Object.keys(saved).length > 0 || Object.keys(pending).length > 0),
  };
}

export function entryFor(state: BoardState, memberId: string): BoardEntry {
  return state.pending[memberId]
    ?? state.saved[memberId]
    ?? state.server.find((row) => row.member_id === memberId)
    ?? { status: state.started ? "absent" : "unmarked", note: "" };
}

function byMember(rows: AttendanceEntry[]) {
  return Object.fromEntries(rows.map((row) => [row.member_id, row]));
}
