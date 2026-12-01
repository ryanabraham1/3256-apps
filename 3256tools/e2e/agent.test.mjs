// End-to-end: the agent account's undo (docs/agent.md), on the local database run.mjs starts.
// Writes made with the x-agent-session header (what `npm run agent -- dev` sends) are logged,
// writes without it aren't, and agent_undo() puts the logged ones back while keeping a later
// edit by someone else. It undoes everything it does, so the other tests see the seed data.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { e2eEnv, localDb, TEST_PART } from "./helpers.mjs";

test("the agent's writes are logged and undone; someone else's later edit is kept", async () => {
  const { supabaseUrl, serviceKey } = e2eEnv();
  const agent = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-agent-session": "agent" } },
  });
  const db = localDb();
  const tracked = await db.rpc("agent_track_tables");
  assert.ifError(tracked.error);
  assert.ok(tracked.data > 10, `logging is on for ${tracked.data} tables`);

  const before = await db.from("fab_parts").select("*").eq("id", TEST_PART.id).single();
  assert.ifError(before.error);

  // someone else's write: not logged
  const other = await db.from("fab_parts").update({ notes: "a teammate's note" }).eq("id", TEST_PART.id);
  assert.ifError(other.error);
  const quiet = await db.from("agent_changes").select("id").is("undone_at", null);
  assert.equal(quiet.data.length, 0, "writes without the header aren't logged");
  await db.from("fab_parts").update({ notes: before.data.notes }).eq("id", TEST_PART.id);

  // the agent adds a part, edits the seeded one, and adds a second part it then deletes
  const added = await agent.from("fab_parts").insert({ name: "E2E agent part", kind: "plate", status: "not_started", quantity: 1, bot: "E2E bot" }).select("id").single();
  assert.ifError(added.error);
  const edited = await agent.from("fab_parts").update({ priority: 3, notes: "agent was here" }).eq("id", TEST_PART.id);
  assert.ifError(edited.error);
  const temp = await agent.from("fab_parts").insert({ name: "E2E agent temp", kind: "plate", status: "not_started", quantity: 1, bot: "E2E bot" }).select("id").single();
  assert.ifError(temp.error);
  const removed = await agent.from("fab_parts").delete().eq("id", temp.data.id);
  assert.ifError(removed.error);
  // ...and a teammate then edits the part the agent added
  const later = await db.from("fab_parts").update({ notes: "kept: edited after the agent" }).eq("id", added.data.id);
  assert.ifError(later.error);

  const log = await db.from("agent_changes").select("table_name, op").is("undone_at", null).order("id");
  assert.ifError(log.error);
  assert.deepEqual(
    log.data.filter((c) => c.table_name === "fab_parts").map((c) => c.op),
    ["INSERT", "UPDATE", "INSERT", "DELETE"],
    "each agent write on fab_parts is logged",
  );

  const dry = await db.rpc("agent_undo", { dry_run: true });
  assert.ifError(dry.error);
  const stillThere = await db.from("fab_parts").select("priority").eq("id", TEST_PART.id).single();
  assert.equal(stillThere.data.priority, 3, "a dry run changes nothing");

  const undo = await db.rpc("agent_undo", { dry_run: false });
  assert.ifError(undo.error);
  const result = (op, pred = () => true) => undo.data.find((r) => r.table_name === "fab_parts" && r.op === op && pred(r))?.result;
  assert.equal(result("UPDATE"), "restored");
  assert.equal(result("DELETE"), "re-added");
  assert.equal(result("INSERT", (r) => r.pk.id === temp.data.id), "deleted");
  assert.match(result("INSERT", (r) => r.pk.id === added.data.id), /^conflict/, "the part a teammate edited since is left alone");

  const after = await db.from("fab_parts").select("*").eq("id", TEST_PART.id).single();
  const fields = (row) => ({ ...row, updated_at: null }); // the table's trigger restamps updated_at
  assert.deepEqual(fields(after.data), fields(before.data), "the edited part is as it was");
  const gone = await db.from("fab_parts").select("id").eq("id", temp.data.id);
  assert.equal(gone.data.length, 0, "the added-then-deleted part is gone again");
  const kept = await db.from("fab_parts").select("notes").eq("id", added.data.id).single();
  assert.equal(kept.data?.notes, "kept: edited after the agent");

  // clean up the conflicted part so the other tests see only the seed data
  await db.from("fab_parts").delete().eq("id", added.data.id);
  const again = await db.rpc("agent_undo", { dry_run: false });
  assert.equal(again.data.length, 0, "nothing left to undo");
});
