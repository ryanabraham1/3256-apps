// Folders in the team robot-log library: the naming rules (lib/robot-logs/folders.ts, the same as
// Mayhem's app/src/suite/logFolders.ts), and the routes that move recordings and rename folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

function load(file, imports, extra = {}) {
  const loaded = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(js, {
    module: loaded,
    exports: loaded.exports,
    require: (name) => {
      if (name in imports) return imports[name];
      throw new Error(`Unexpected import ${name}`);
    },
    Request,
    Response,
    URL,
    Buffer,
    Intl,
    ...extra,
  });
  return loaded.exports;
}
/** Values made in the loaded module's own realm compare by content, not prototype. */
const plain = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const eq = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);
const folders = load("lib/robot-logs/folders.ts", {});
const DEVICE_TOKEN = "mhm_" + "x".repeat(43);
const SHARED_TOKEN = "s".repeat(40);

/** A Supabase stand-in that records what each query did. */
function fakeDB({ fail = null, rpcResult = 3, rpcError = null, devices = true } = {}) {
  const calls = [];
  const db = {
    calls,
    from(table) {
      const call = { table, ops: [] };
      calls.push(call);
      const q = {};
      for (const op of ["select", "eq", "is", "in", "order", "limit", "lt", "update", "upsert"])
        q[op] = (...args) => {
          call.ops.push([op, ...args]);
          return q;
        };
      q.maybeSingle = async () => {
        if (table === "robot_log_devices")
          return devices ? { data: { id: "d1", name: "Pit laptop" }, error: null } : { data: null, error: null };
        return { data: { size: 12, status: "pending" }, error: null };
      };
      q.then = (resolve) => {
        if (fail && call.ops.some(([op]) => op === fail)) return resolve({ data: null, error: { message: "boom" } });
        const ids = call.ops.find(([op]) => op === "in")?.[2] ?? [];
        resolve({ data: ids.map((sha256) => ({ sha256 })), error: null });
      };
      return q;
    },
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      if (rpcError) return { data: null, error: rpcError };
      if (name === "robot_log_folders") return { data: [{ folder: "Week 2", logs: "4" }], error: null };
      return { data: rpcResult, error: null };
    },
    storage: {
      from: () => ({
        info: async () => ({ data: null, error: null }),
        createSignedUploadUrl: async () => ({ data: { signedUrl: "https://storage.test/signed" }, error: null }),
      }),
    },
  };
  return db;
}
function routes(db, { authed = true } = {}) {
  const supabase = { supabaseAdmin: () => db };
  const access = load(
    "lib/robot-logs/access.ts",
    {
      "server-only": {},
      "node:crypto": { createHash, randomBytes, timingSafeEqual },
      "@/lib/auth": { isAuthed: async () => authed },
      "@/lib/supabase": supabase,
    },
    { process: { env: { ROBOT_LOG_UPLOAD_TOKEN: SHARED_TOKEN } } },
  );
  const imports = { "@/lib/supabase": supabase, "@/lib/robot-logs/access": access, "@/lib/robot-logs/folders": folders, "@/lib/robot-logs/shared": { SHARED_VERSION: "test" } };
  return {
    list: load("app/api/robot-logs/route.ts", imports),
    folders: load("app/api/robot-logs/folders/route.ts", imports),
  };
}
const patch = (path, body, headers = {}) =>
  new Request(`https://tools.test/api/robot-logs${path}`, { method: "PATCH", headers, body: JSON.stringify(body) });
const hash = (c) => c.repeat(64);

test("folder names are trimmed per part, nest with /, and are limited to 80 characters", () => {
  const { normalizeFolder } = folders;
  assert.equal(normalizeFolder("  Week 2 /  Quals  "), "Week 2/Quals");
  assert.equal(normalizeFolder("a//b/"), "a/b");
  assert.equal(normalizeFolder("Practice   day"), "Practice day");
  assert.equal(normalizeFolder("   "), null);
  assert.equal(normalizeFolder(" / "), null);
  assert.equal(normalizeFolder(null), null);
  assert.equal(normalizeFolder(undefined), null);
  assert.equal(normalizeFolder("x".repeat(80)), "x".repeat(80));
  assert.throws(() => normalizeFolder("x".repeat(81)), /80 characters/);
  assert.throws(() => normalizeFolder("a\nb"), /control/);
  assert.throws(() => normalizeFolder(5), /text/);
});

test("the library groups folders in name order with their parents, then unfiled, newest first within each", () => {
  const logs = [
    { sha256: "1", folder: "Week 10" },
    { sha256: "2", folder: null },
    { sha256: "3", folder: "Week 2/Quals" },
    { sha256: "4", folder: "Week 10" },
    { sha256: "5" },
  ];
  const groups = folders.folderGroups(logs, [{ name: "Week 10", count: 5 }]);
  eq(
    groups.map((g) => [g.path, g.label, g.depth, g.logs.map((l) => l.sha256), g.total, g.unloaded]),
    [
      ["Week 2", "Week 2", 0, [], 1, 0],
      ["Week 2/Quals", "Quals", 1, ["3"], 1, 0],
      ["Week 10", "Week 10", 0, ["1", "4"], 5, 3],
      [null, "Unfiled", 0, ["2", "5"], 2, 0],
    ],
  );
  // No folders: one unfiled group, which the lists show without a header.
  eq(folders.folderGroups([{ sha256: "1" }]).map((g) => g.path), [null]);
  assert.equal(folders.hiddenByCollapse("Week 2/Quals", new Set(["Week 2"])), true);
  assert.equal(folders.hiddenByCollapse("Week 2", new Set(["Week 2"])), false);
  assert.equal(folders.hiddenByCollapse("Week 20", new Set(["Week 2"])), false);
  assert.equal(folders.hiddenByCollapse(null, new Set(["Week 2"])), false);
});

test("renaming a folder carries the folders inside it; deleting one unfiles its recordings", () => {
  const { renamedFolder, renameProblem, countsAfterMove, countsAfterRename } = folders;
  assert.equal(renamedFolder("Week 2/Quals", "Week 2", "Champs"), "Champs/Quals");
  assert.equal(renamedFolder("Week 2", "Week 2", "Champs"), "Champs");
  assert.equal(renamedFolder("Week 20", "Week 2", "Champs"), "Week 20");
  assert.equal(renamedFolder("Week 2/Quals", "Week 2", null), null);
  assert.equal(renamedFolder(null, "Week 2", "x"), null);
  assert.match(renameProblem(["A/" + "b".repeat(70)], "A", "x".repeat(20)), /longer than 80/);
  assert.equal(renameProblem(["A/b"], "A", "B"), "");
  eq(
    countsAfterMove([{ name: "A", count: 2 }], [{ from: "A", to: "B" }, { from: null, to: "B" }]),
    [{ name: "A", count: 1 }, { name: "B", count: 2 }],
  );
  eq(countsAfterMove([{ name: "A", count: 1 }], [{ from: "A", to: null }]), []);
  eq(
    countsAfterRename([{ name: "A", count: 1 }, { name: "A/q", count: 2 }, { name: "B", count: 4 }], "A", "B"),
    [{ name: "B", count: 5 }, { name: "B/q", count: 2 }],
  );
  eq(countsAfterRename([{ name: "A/q", count: 2 }, { name: "C", count: 1 }], "A", null), [{ name: "C", count: 1 }]);
});

test("the list returns each recording's folder and every folder's count, and lists one folder on request", async () => {
  const db = fakeDB();
  const { list } = routes(db);
  const response = await list.GET(new Request("https://tools.test/api/robot-logs"));
  assert.equal(response.status, 200);
  eq((await response.json()).folders, [{ name: "Week 2", count: 4 }]);
  assert.match(db.calls[0].ops[0][1], /\bfolder\b/);
  const one = fakeDB();
  await routes(one).list.GET(new Request("https://tools.test/api/robot-logs?folder=%20Week%202%20/Quals"));
  eq(one.calls[0].ops.find(([op, column]) => op === "eq" && column === "folder"), ["eq", "folder", "Week 2/Quals"]);
  assert.equal((await routes(fakeDB()).list.GET(new Request("https://tools.test/api/robot-logs?folder=%20"))).status, 400);
  // Before the folders migration: no folder column and no counts, and the library still lists.
  const old = fakeDB({ rpcError: { message: "missing" } });
  let first = true;
  const from = old.from;
  old.from = (table) => {
    const q = from(table);
    const then = q.then;
    q.then = (resolve) => (first ? ((first = false), resolve({ data: null, error: { message: "no column" } })) : then(resolve));
    return q;
  };
  const listed = await routes(old).list.GET(new Request("https://tools.test/api/robot-logs"));
  assert.equal(listed.status, 200);
  eq((await listed.json()).folders, []);
});

test("teammates and Mayhem devices move recordings into and out of folders; the shared token and other sites cannot", async () => {
  const db = fakeDB();
  const { list } = routes(db);
  const ids = [hash("a"), hash("b")];
  const ok = await list.PATCH(patch("", { ids, folder: " Week 2 / Quals " }));
  assert.equal(ok.status, 200);
  eq(await ok.json(), { moved: 2, folder: "Week 2/Quals" });
  const update = db.calls.at(-1).ops;
  eq(update.find(([op]) => op === "update"), ["update", { folder: "Week 2/Quals" }]);
  eq(update.find(([op]) => op === "in"), ["in", "sha256", ids]);

  const out = await list.PATCH(patch("", { ids: [hash("a")], folder: null }));
  eq(await out.json(), { moved: 1, folder: null });

  const device = await routes(fakeDB(), { authed: false }).list.PATCH(
    patch("", { ids, folder: "A" }, { authorization: `Bearer ${DEVICE_TOKEN}` }),
  );
  assert.equal(device.status, 200, "a signed-in Mayhem laptop can organize");

  const untouched = fakeDB();
  const denied = routes(untouched, { authed: false }).list;
  assert.equal((await denied.PATCH(patch("", { ids, folder: "A" }, { authorization: `Bearer ${SHARED_TOKEN}` }))).status, 401);
  assert.equal((await denied.PATCH(patch("", { ids, folder: "A" }))).status, 401);
  assert.equal((await routes(untouched).list.PATCH(patch("", { ids, folder: "A" }, { origin: "https://attacker.test" }))).status, 401);
  assert.equal(untouched.calls.filter((c) => c.table === "robot_logs").length, 0, "nothing is touched before authorization");

  for (const body of [{ ids: [], folder: "A" }, { ids: ["nope"], folder: "A" }, { ids, folder: "x".repeat(81) }, { ids }])
    assert.equal((await list.PATCH(patch("", body))).status, 400, JSON.stringify(body));
  assert.equal((await list.PATCH(patch("", { ids: Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(64, "0")), folder: "A" }))).status, 400);
  assert.equal((await routes(fakeDB({ fail: "update" })).list.PATCH(patch("", { ids, folder: "A" }))).status, 503);
});

test("renaming or deleting a folder goes through one database call, with the same sign-in rules", async () => {
  const db = fakeDB();
  const route = routes(db).folders;
  const renamed = await route.PATCH(patch("/folders", { from: "Week 2", to: " Champs / Day 1" }));
  assert.equal(renamed.status, 200);
  eq(await renamed.json(), { moved: 3, from: "Week 2", to: "Champs/Day 1" });
  eq(db.calls.at(-1), { rpc: "rename_robot_log_folder", args: { old_name: "Week 2", new_name: "Champs/Day 1" } });

  const deleted = await route.PATCH(patch("/folders", { from: "Week 2", to: null }));
  eq(await deleted.json(), { moved: 3, from: "Week 2", to: null });
  eq(db.calls.at(-1).args, { old_name: "Week 2", new_name: null });

  assert.equal((await route.PATCH(patch("/folders", { from: " ", to: "B" }))).status, 400);
  assert.equal((await route.PATCH(patch("/folders", { from: "A" }))).status, 400, "an explicit null is needed to delete");
  const tooLong = await routes(fakeDB({ rpcError: { code: "23514" } })).folders.PATCH(patch("/folders", { from: "A", to: "B" }));
  assert.equal(tooLong.status, 400);
  assert.match((await tooLong.json()).error, /80 characters/);

  const untouched = fakeDB();
  const denied = routes(untouched, { authed: false }).folders;
  assert.equal((await denied.PATCH(patch("/folders", { from: "A", to: null }, { authorization: `Bearer ${SHARED_TOKEN}` }))).status, 401);
  assert.equal((await denied.PATCH(patch("/folders", { from: "A", to: null }))).status, 401);
  assert.equal(untouched.calls.filter((c) => c.rpc).length, 0);
  const device = await routes(fakeDB(), { authed: false }).folders.PATCH(
    patch("/folders", { from: "A", to: "B" }, { authorization: `Bearer ${DEVICE_TOKEN}` }),
  );
  assert.equal(device.status, 200);
});

test("an upload can name its folder, which files the recording unless it is already filed", async () => {
  const db = fakeDB();
  const { list } = routes(db);
  const body = { sha256: hash("c"), name: "Q12.wpilog", size: 12, folder: "Week 2/Quals" };
  const response = await list.POST(new Request("https://tools.test/api/robot-logs", { method: "POST", body: JSON.stringify(body) }));
  assert.equal(response.status, 200);
  const filed = db.calls.find((c) => c.ops.some(([op, value]) => op === "update" && value?.folder));
  assert.ok(filed, "the folder was set");
  eq(filed.ops.find(([op]) => op === "update")[1], { folder: "Week 2/Quals" });
  eq(filed.ops.find(([op]) => op === "is"), ["is", "folder", null], "only an unfiled recording is filed");
  const bad = await list.POST(new Request("https://tools.test/api/robot-logs", { method: "POST", body: JSON.stringify({ ...body, folder: "x".repeat(81) }) }));
  assert.equal(bad.status, 400);
  const plain = fakeDB();
  await routes(plain).list.POST(new Request("https://tools.test/api/robot-logs", { method: "POST", body: JSON.stringify({ ...body, folder: undefined }) }));
  assert.equal(plain.calls.some((c) => c.ops.some(([op]) => op === "is")), false, "no folder, no filing");
});

test("the folders migration is additive and keeps the functions server-only", () => {
  const sql = fs.readFileSync("supabase/migrations/20261214180000_robot_log_folders.sql", "utf8");
  assert.match(sql, /add column if not exists folder text/);
  assert.doesNotMatch(sql, /drop |alter column|not null default/i);
  for (const fn of ["robot_log_folders()", "rename_robot_log_folder(text, text)"]) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), fn);
    assert.ok(sql.includes(`grant execute on function public.${fn} to service_role;`), fn);
  }
});
