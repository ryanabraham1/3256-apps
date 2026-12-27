import assert from "node:assert/strict";
import test from "node:test";
import { rosterShown } from "../src/lib/roster";

test("a page opens on the lead's own roster", () => {
  assert.equal(rosterShown(undefined, "Fab"), "Fab");
  assert.equal(rosterShown(null, null), undefined);
});

test("any lead can switch to another subteam or the whole team", () => {
  assert.equal(rosterShown("Design", "Fab"), "Design");
  assert.equal(rosterShown("all", "Fab"), undefined);
  assert.equal(rosterShown("Design", null), "Design");
});

test("a made-up roster falls back to the lead's own", () => {
  for (const asked of ["Robots", "", ["Design", "all"], 7]) assert.equal(rosterShown(asked, "Fab"), "Fab");
});
