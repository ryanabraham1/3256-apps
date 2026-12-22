import assert from "node:assert/strict";
import test from "node:test";
import { groupBy, percent, tally } from "../src/lib/tally";
import type { AttendanceStatus } from "../src/lib/types";

const entries = (...statuses: AttendanceStatus[]) => statuses.map((status) => ({ status }));

test("late counts as attended and excused is left out of the rate", () => {
  assert.deepEqual(tally(entries("present", "late", "excused", "absent")), {
    present: 1, late: 1, excused: 1, absent: 1, recorded: 4, rate: 2 / 3,
  });
  assert.equal(percent(2 / 3, 100), 67);
});

test("with nothing to rate, the caller picks what to show", () => {
  assert.equal(tally(entries("excused")).rate, null);
  assert.equal(percent(null, 100), 100);
  assert.equal(percent(null, 0), 0);
  assert.equal(percent(0, 100), 0);
});

test("groupBy keeps every row, in order", () => {
  const groups = groupBy(["a1", "b1", "a2"], (row) => row[0]);
  assert.deepEqual([...groups], [["a", ["a1", "a2"]], ["b", ["b1"]]]);
});
