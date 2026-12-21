import assert from "node:assert/strict";
import test from "node:test";
import { entryFor, newBoard, withResult, withServerRows, withTaps } from "../src/lib/board";
import type { AttendanceEntry, AttendanceStatus } from "../src/lib/types";

const row = (member_id: string, status: AttendanceStatus, note = ""): AttendanceEntry => ({ member_id, status, note });
const status = (board: ReturnType<typeof newBoard>, id: string) => entryFor(board, id).status;

test("a member added after the board opened shows as unmarked", () => {
  const board = withServerRows(newBoard([row("ann", "present")]), [row("ann", "present")]);
  assert.deepEqual(entryFor(board, "new"), { status: "unmarked", note: "" });
});

test("the first tap of the day shows everyone else absent, and a failed one undoes that", () => {
  const tap = [row("ann", "present")];
  const started = withTaps(newBoard([]), tap, true);
  assert.equal(status(started, "ann"), "present");
  assert.equal(status(started, "bo"), "absent");
  assert.equal(status(withResult(started, tap, true), "bo"), "absent");
  const failed = withResult(started, tap, false);
  assert.equal(status(failed, "ann"), "unmarked");
  assert.equal(status(failed, "bo"), "unmarked");
});

test("a failed save goes back to the last saved status", () => {
  const here = [row("ann", "present")];
  const late = [row("ann", "late")];
  const board = withResult(withTaps(newBoard([row("ann", "absent")]), here, false), here, true);
  assert.equal(status(withResult(withTaps(board, late, false), late, false), "ann"), "present");
});

test("a tap made while an older save is out survives that save", () => {
  const first = [row("ann", "present")];
  const second = [row("ann", "late")];
  const board = withTaps(withTaps(newBoard([]), first, true), second, false);
  assert.equal(status(withResult(board, first, true), "ann"), "late");
  assert.equal(status(withResult(board, first, false), "ann"), "late");
});

test("a refresh shows another lead's change but keeps a tap that hasn't saved", () => {
  const tap = [row("ann", "present")];
  const board = withTaps(newBoard([row("ann", "absent"), row("bo", "absent")]), tap, false);
  const refreshed = withServerRows(board, [row("ann", "absent"), row("bo", "excused", "sick")]);
  assert.equal(status(refreshed, "ann"), "present");
  assert.deepEqual(entryFor(refreshed, "bo"), row("bo", "excused", "sick"));
});

test("a board left open overnight starts the new day unmarked", () => {
  const tap = [row("ann", "present")];
  const yesterday = withResult(withTaps(newBoard([]), tap, true), tap, true);
  const today = withServerRows(yesterday, []);
  assert.equal(status(today, "ann"), "unmarked");
  assert.equal(status(today, "bo"), "unmarked");
});
