import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
function load(file, imports, extra = {}) {
  const loadedModule = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  vm.runInNewContext(js, {
    module: loadedModule,
    exports: loadedModule.exports,
    require: (name) => {
      if (name in imports) return imports[name];
      // Folder naming rules have no dependencies; every route gets the real ones.
      if (name === "@/lib/robot-logs/folders") return load("lib/robot-logs/folders.ts", {});
      throw new Error(`Unexpected import ${name}`);
    },
    Request,
    Response,
    URL,
    Buffer,
    AbortSignal,
    Intl,
    ...extra,
  });
  return loadedModule.exports;
}
const access = (authed = false, token = "a".repeat(40), db = null) =>
  load(
    "lib/robot-logs/access.ts",
    {
      "server-only": {},
      "node:crypto": { createHash, randomBytes, timingSafeEqual },
      "@/lib/auth": { isAuthed: async () => authed },
      "@/lib/supabase": {
        supabaseAdmin: () => {
          if (!db) throw new Error("must not access DB");
          return db;
        },
      },
    },
    { process: { env: { ROBOT_LOG_UPLOAD_TOKEN: token } } },
  );
test("sign-in preserves the shared recording URL and its query string", async () => {
  const response = () => ({ cookies: { getAll: () => [], set() {} }, headers: { set() {} } });
  const session = load("lib/work-session.ts", {
    "next/server": { NextResponse: {
      next: response,
      redirect: url => ({ ...response(), location: url.toString() }),
    } },
    "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => ({ data: null, error: null }) } }) },
    "./work-cookie": { WORK_COOKIE_OPTIONS: {} },
  }, { process: { env: {} } });
  const { proxy } = load("proxy.ts", { "@/lib/work-session": session });
  const url = new URL("https://tools.test/logs?log=" + "a".repeat(64));
  const result = await proxy({ nextUrl: url, url: url.toString(), cookies: { getAll: () => [] } });
  assert.equal(new URL(result.location).searchParams.get("next"), url.pathname + url.search);
});
test("the shared upload token does not grant team browsing, and invalid tokens fail closed", async () => {
  const a = access();
  assert.equal(
    (await a.uploadAuth(
      new Request("https://tools.test/api/robot-logs", {
        headers: { authorization: "Bearer " + "a".repeat(40) },
      }),
    )) !== null,
    true,
  );
  assert.equal(
    (await a.uploadAuth(
      new Request("https://tools.test/api/robot-logs", {
        headers: { authorization: "Bearer wrong" },
      }),
    )) !== null,
    false,
  );
  assert.equal(
    (await access(true).uploadAuth(
      new Request("https://tools.test/api/robot-logs", {
        headers: { origin: "https://attacker.test" },
      }),
    )) !== null,
    false,
  );
  const routes = load("app/api/robot-logs/route.ts", {
    "@/lib/robot-logs/shared": { SHARED_VERSION: "test" },
    "@/lib/auth": { isAuthed: async () => false },
    "@/lib/supabase": {
      supabaseAdmin: () => {
        throw new Error("must not access DB");
      },
    },
    "@/lib/robot-logs/access": a,
  });
  assert.equal(
    (
      await routes.GET(
        new Request("https://tools.test/api/robot-logs", {
          headers: { authorization: "Bearer " + "a".repeat(40) },
        }),
      )
    ).status,
    401,
  );
});
test("metadata input is bounded before database access", async () => {
  const a = access();
  await assert.rejects(
    () =>
      a.smallJSON(
        new Request("https://tools.test", {
          method: "POST",
          body: "x".repeat(9000),
        }),
      ),
    /8 KB/,
  );
  const routes = load("app/api/robot-logs/route.ts", {
    "@/lib/robot-logs/shared": { SHARED_VERSION: "test" },
    "@/lib/auth": { isAuthed: async () => true },
    "@/lib/supabase": {
      supabaseAdmin: () => {
        throw new Error("must not access DB");
      },
    },
    "@/lib/robot-logs/access": access(true),
  });
  for (const body of [
    { sha256: "bad", name: "test.wpilog", size: 12 },
    { sha256: "a".repeat(64), name: "../test.wpilog", size: 12 },
    { sha256: "a".repeat(64), name: "test.wpilog", size: 300 * 1024 * 1024 },
  ])
    assert.equal(
      (
        await routes.POST(
          new Request("https://tools.test/api/robot-logs", {
            method: "POST",
            body: JSON.stringify(body),
          }),
        )
      ).status,
      400,
    );
});
function routesFor({
  storedSize = 12,
  status = "pending",
  fileSize = null,
} = {}) {
  const row = { size: storedSize, status };
  let signed = 0,
    updates = 0;
  const db = {
    from() {
      const q = {
        upsert: async () => ({ error: null }),
        select: () => q,
        eq: () => q,
        single: async () => ({ data: row, error: null }),
        maybeSingle: async () => ({ data: row, error: null }),
        update() {
          updates++;
          return q;
        },
        then(resolve) {
          resolve({ data: row, error: null });
        },
      };
      return q;
    },
    storage: {
      from() {
        return {
          info: async () => ({
            data: fileSize === null ? null : { size: fileSize },
            error: null,
          }),
          createSignedUploadUrl: async () => {
            signed++;
            return {
              data: { signedUrl: "https://storage.test/signed" },
              error: null,
            };
          },
        };
      },
    },
  };
  const routes = load("app/api/robot-logs/route.ts", {
    "@/lib/robot-logs/shared": { SHARED_VERSION: "test" },
    "@/lib/auth": { isAuthed: async () => true },
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": access(true),
  });
  return { ...routes, counts: () => ({ signed, updates }) };
}
const post = (body) =>
  new Request("https://tools.test/api/robot-logs", {
    method: "POST",
    body: JSON.stringify(body),
  });
const metadata = { sha256: "a".repeat(64), name: "test.wpilog", size: 12 };
test("uploads go directly to signed private storage and retries recover confirmation", async () => {
  const fresh = routesFor();
  const response = await fresh.POST(post(metadata));
  assert.equal(response.status, 200);
  assert.equal(
    (await response.json()).uploadUrl,
    "https://storage.test/signed",
  );
  assert.equal(fresh.counts().signed, 1);
  const retry = routesFor({ fileSize: 12 });
  assert.equal(
    (await (await retry.POST(post(metadata))).json()).alreadyUploaded,
    true,
  );
  assert.equal(retry.counts().signed, 0);
  assert.equal(retry.counts().updates, 1);
});
test("confirmation refuses truncated or mismatched stored files", async () => {
  const routes = routesFor({ fileSize: 11 });
  assert.equal(
    (await routes.POST(post({ sha256: metadata.sha256, complete: true })))
      .status,
    409,
  );
  assert.equal(routes.counts().updates, 0);
});

/** A tiny in-memory stand-in for the robot_log_devices table. */
function deviceDB(devices = []) {
  const calls = [];
  return {
    devices,
    calls,
    from(table) {
      const filters = [];
      let patch = null,
        insert = null;
      const rows = () => devices.filter((d) => filters.every((f) => f(d)));
      const q = {
        select: () => q,
        order: () => q,
        eq(column, value) {
          filters.push((d) => d[column] === value);
          return q;
        },
        is(column, value) {
          filters.push((d) => (d[column] ?? null) === value);
          return q;
        },
        update(values) {
          patch = values;
          return q;
        },
        insert(values) {
          insert = { id: `00000000-0000-4000-8000-${String(devices.length).padStart(12, "0")}`, created_at: "2026-11-11T00:00:00Z", last_used_at: null, ...values };
          return q;
        },
        async maybeSingle() {
          calls.push(table);
          return { data: rows()[0] ?? null, error: null };
        },
        async single() {
          if (insert) devices.push(insert);
          return { data: insert, error: null };
        },
        then(resolve) {
          if (patch) {
            const hit = rows();
            hit.forEach((d) => Object.assign(d, patch));
            resolve({ data: hit, error: null });
          } else resolve({ data: rows(), count: rows().length, error: null });
        },
      };
      return q;
    },
  };
}
const bearer = (token) =>
  new Request("https://tools.test/api/robot-logs", { headers: { authorization: "Bearer " + token } });

test("device tokens upload until revoked, and only their hash is ever looked up", async () => {
  const token = "mhm_" + "x".repeat(43);
  const hash = createHash("sha256").update(token).digest("hex");
  const db = deviceDB([{ id: "d1", name: "Pit laptop", token_hash: hash, revoked_at: null }]);
  const a = access(false, "", db);
  assert.deepEqual({ ...(await a.uploadAuth(bearer(token))) }, { kind: "device", id: "d1", name: "Pit laptop" });
  assert.ok(db.devices[0].last_used_at, "records when the device was last used");
  assert.equal(await a.uploadAuth(bearer("mhm_" + "y".repeat(43))), null);
  db.devices[0].revoked_at = "2026-11-11T00:00:00Z";
  assert.equal(await a.uploadAuth(bearer(token)), null);
  // Tokens without the device prefix never reach the database.
  const quiet = deviceDB();
  assert.equal(await access(false, "", quiet).uploadAuth(bearer("z".repeat(50))), null);
  assert.equal(quiet.calls.length, 0);
});

test("the legacy shared token still uploads and a database outage fails closed", async () => {
  const a = access(false, "s".repeat(40), deviceDB());
  assert.deepEqual({ ...(await a.uploadAuth(bearer("s".repeat(40)))) }, { kind: "shared" });
  const broken = access(false, "", { from() { throw new Error("db down"); } });
  assert.equal(await broken.uploadAuth(bearer("mhm_" + "x".repeat(43))), null);
});

test("teammates create, list and revoke devices; tokens are shown once and stored hashed", async () => {
  const db = deviceDB();
  const a = access(true, "", db);
  const imports = {
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": a,
  };
  const devices = load("app/api/robot-logs/devices/route.ts", imports);
  const created = await devices.POST(
    new Request("https://tools.test/api/robot-logs/devices", { method: "POST", body: JSON.stringify({ name: "Pit laptop" }) }),
  );
  assert.equal(created.status, 201);
  const { token, device } = await created.json();
  assert.match(token, /^mhm_[A-Za-z0-9_-]{43}$/);
  assert.equal(db.devices[0].token_hash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(db.devices).includes(token), "the raw token is never stored");
  const listed = await (await devices.GET(new Request("https://tools.test/api/robot-logs/devices"))).json();
  assert.equal(listed.devices.length, 1);
  assert.ok(!JSON.stringify(listed).includes(token));
  assert.equal((await a.uploadAuth(bearer(token))).kind, "device");
  const one = load("app/api/robot-logs/devices/[deviceId]/route.ts", imports);
  const revoked = await one.DELETE(new Request("https://tools.test/x", { method: "DELETE" }), {
    params: Promise.resolve({ deviceId: device.id }),
  });
  assert.equal(revoked.status, 200);
  assert.equal(await a.uploadAuth(bearer(token)), null);
  for (const name of ["", "x".repeat(61)])
    assert.equal(
      (await devices.POST(new Request("https://tools.test/api/robot-logs/devices", { method: "POST", body: JSON.stringify({ name }) }))).status,
      400,
    );
});

test("device management needs a same-site team sign-in, not an upload token", async () => {
  const db = deviceDB();
  const outsider = load("app/api/robot-logs/devices/route.ts", {
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": access(false, "s".repeat(40), db),
  });
  assert.equal((await outsider.GET(bearer("s".repeat(40)))).status, 401);
  const crossSite = load("app/api/robot-logs/devices/route.ts", {
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": access(true, "", db),
  });
  assert.equal(
    (await crossSite.POST(new Request("https://tools.test/api/robot-logs/devices", { method: "POST", headers: { origin: "https://attacker.test" }, body: JSON.stringify({ name: "x" }) }))).status,
    401,
  );
});

test("device tokens browse and download the team library until revoked; the shared token cannot", async () => {
  const token = "mhm_" + "x".repeat(43);
  const hash = "b".repeat(64);
  const devices = deviceDB([
    { id: "d1", name: "Pit laptop", token_hash: createHash("sha256").update(token).digest("hex"), revoked_at: null },
  ]);
  const a = access(false, "s".repeat(40), devices);
  const row = { sha256: hash, name: "match.wpilog", size: 2048, created_at: "2026-11-11T00:00:00Z" };
  const library = {
    from() {
      const q = {
        select: () => q, eq: () => q, order: () => q, limit: () => q, lt: () => q, in: () => q,
        maybeSingle: async () => ({ data: { name: row.name }, error: null }),
        then: (resolve) => resolve({ data: [row], error: null }),
      };
      return q;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://storage.test/signed" }, error: null }) }) },
  };
  const imports = { "@/lib/supabase": { supabaseAdmin: () => library }, "@/lib/robot-logs/access": a, "@/lib/robot-logs/shared": { SHARED_VERSION: "test" } };
  const list = load("app/api/robot-logs/route.ts", imports);
  const file = load("app/api/robot-logs/[id]/file/route.ts", imports);
  const params = { params: Promise.resolve({ id: hash }) };
  const listed = await list.GET(bearer(token));
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).logs[0].sha256, hash);
  const signed = await file.GET(bearer(token), params);
  assert.deepEqual(await signed.json(), { url: "https://storage.test/signed", name: "match.wpilog" });
  assert.equal((await list.GET(bearer("s".repeat(40)))).status, 401, "shared token stays upload-only");
  assert.equal((await file.GET(bearer("s".repeat(40)), params)).status, 401);
  devices.devices[0].revoked_at = "2026-11-11T00:00:00Z";
  assert.equal((await list.GET(bearer(token))).status, 401);
  assert.equal((await file.GET(bearer(token), params)).status, 401);
});

test("only same-site team admins can delete a recording, which removes the file then the row", async () => {
  const hash = "d".repeat(64);
  const calls = [];
  const db = {
    from() {
      const q = {
        select: () => q,
        eq: () => q,
        delete() { calls.push("row"); return q; },
        maybeSingle: async () => ({ data: { sha256: hash }, error: null }),
        then: (resolve) => resolve({ error: null }),
      };
      return q;
    },
    storage: { from: () => ({ remove: async (paths) => { calls.push(`file:${paths[0]}`); return { error: null }; } }) },
  };
  const route = (role) =>
    load("app/api/robot-logs/[id]/route.ts", {
      "@/lib/work-auth": { getWorkUser: async () => (role ? { role } : null) },
      "@/lib/supabase": { supabaseAdmin: () => db },
      "@/lib/robot-logs/access": access(),
    });
  const params = { params: Promise.resolve({ id: hash }) };
  const del = (headers = {}) => new Request(`https://tools.test/api/robot-logs/${hash}`, { method: "DELETE", headers });
  assert.equal((await route(null).DELETE(del(), params)).status, 401);
  assert.equal((await route("member").DELETE(del(), params)).status, 403);
  assert.equal((await route("admin").DELETE(del({ authorization: "Bearer mhm_" + "x".repeat(43) }), params)).status, 403);
  assert.equal((await route("admin").DELETE(del({ origin: "https://attacker.test" }), params)).status, 403);
  assert.equal(calls.length, 0, "nothing is touched before authorization");
  assert.equal((await route("admin").DELETE(del(), { params: Promise.resolve({ id: "nope" }) })).status, 400);
  const ok = await route("admin").DELETE(del(), params);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, [`file:${hash}.wpilog`, "row"]);
});

test("library headings name each calendar day", () => {
  const { dayLabel } = load("lib/robot-logs/day.ts", {});
  const now = new Date(2026, 10, 11, 15, 0);
  const at = (d, h = 9) => new Date(2026, 10, d, h).toISOString();
  assert.match(dayLabel(at(11, 1), now), /^Today · /);
  assert.match(dayLabel(at(10, 23), now), /^Yesterday · /);
  assert.match(dayLabel(at(9), now), /^Monday · /);
  assert.doesNotMatch(dayLabel(at(1), now), /·/);
  assert.match(dayLabel(new Date(2025, 2, 2).toISOString(), now), /2025/);
  assert.notEqual(dayLabel(at(10, 1), now), dayLabel(at(9, 23), now));
});

test("power findings match Mayhem: real brownout flag, quiet on a healthy battery, one finding per dip", () => {
  const { analyze, suggestMapping } = load("lib/robot-logs/core/analysis.ts", {}, { Math, Number, Array, Map, Set, Object, JSON });
  const series = (f) => Array.from({ length: 1001 }, (_, i) => ({ time: i * 0.02, value: f(i * 0.02) }));
  const amps = (t) => (t % 5 > 2 && t % 5 < 2.4 ? 200 : 30);
  const match = (ocv, r) => ({ name: "match", duration: 20, warnings: [], channels: [
    { name: "DS:enabled", type: "boolean", samples: [{ time: 0, value: false }, { time: 2, value: true }] },
    { name: "/RealOutputs/SystemStats/BatteryVoltage", type: "double", samples: series((t) => (t < 2 ? ocv : ocv - r * amps(t))) },
    { name: "/RealOutputs/Sim/TotalCurrentAmps", type: "double", samples: series((t) => (t < 2 ? 0 : amps(t))) },
    { name: "NT:/SmartDashboard/Checks/No Brownout", type: "boolean", samples: [{ time: 0, value: true }] },
    { name: "/RealOutputs/SystemStats/BrownedOut", type: "boolean", samples: [{ time: 0, value: false }] },
  ] });
  assert.equal(suggestMapping(match(12.7, 0.022).channels).brownout, "/RealOutputs/SystemStats/BrownedOut");
  assert.equal(analyze(match(12.7, 0.022)).findings.length, 0);
  const titles = analyze(match(12.1, 0.034)).findings.map((f) => f.title);
  assert.ok(titles.includes("Weak battery or loose connection"));
  assert.ok(titles.includes("Battery not fully charged"));
  assert.equal(titles.filter((t) => t === "Voltage below brownout level").length, 4);
});

test("a current logged twice, by the robot and as its NetworkTables copy, counts once", () => {
  const { currentBreakdown } = load("lib/robot-logs/core/analysis.ts", {}, { Math, Number, Array, Map, Set, Object, JSON });
  const samples = Array.from({ length: 101 }, (_, i) => ({ time: i * 0.02, value: 40 }));
  const channels = ["/Intake/rollerSupplyCurrent", "NT:/Intake/rollerSupplyCurrent"].map((name) => ({ name, type: "double", samples }));
  assert.deepEqual([...currentBreakdown({ name: "match", duration: 2, warnings: [], channels })].map((c) => c.channel), ["/Intake/rollerSupplyCurrent"]);
});

test("findings carry shared advice, a short summary and draws, like Mayhem's compact finding rows", () => {
  const { analyze, shortSignalName } = load("lib/robot-logs/core/analysis.ts", {}, { Math, Number, Array, Map, Set, Object, JSON });
  const series = (f) => Array.from({ length: 1001 }, (_, i) => ({ time: i * 0.02, value: f(i * 0.02) }));
  const high = (t) => t > 5 && t < 8;
  const rec = { name: "match", duration: 20, warnings: [], channels: [
    { name: "/RealOutputs/SystemStats/BatteryVoltage", type: "double", samples: series(() => 12.5) },
    { name: "/RealOutputs/Sim/TotalCurrentAmps", type: "double", samples: series((t) => (high(t) ? 250 : 30)) },
    { name: "/Intake/rollerSupplyCurrent", type: "double", samples: series((t) => (high(t) ? 200 : 0)) },
  ] };
  const [f] = analyze(rec).findings.filter((x) => x.title === "Sustained high current");
  assert.match(f.summary, /^\d+\.\d s · peak 250 A$/);
  assert.match(f.advice, /120 A main breaker/);
  assert.equal(f.draws[0].name, "/Intake/rollerSupplyCurrent");
  assert.equal(shortSignalName("/Shooter/shooterMotorSupplyCurrents/3"), "Shooter · shooterMotor 3");
  assert.equal(shortSignalName("/indexer/indexerSupplyCurrentLeft"), "indexer · indexerLeft");
});

/** An in-memory stand-in for the Supabase tables the sign-in routes use. */
function memoryDB(tables = {}) {
  const rows = (t) => (tables[t] ??= []);
  return {
    tables,
    from(table) {
      const filters = [];
      let op = "select",
        patch = null,
        added = null,
        head = false;
      const matching = () => rows(table).filter((r) => filters.every((f) => f(r)));
      const run = () => {
        if (op === "update") {
          const hit = matching();
          hit.forEach((r) => Object.assign(r, patch));
          return hit;
        }
        if (op === "delete") {
          const hit = matching();
          tables[table] = rows(table).filter((r) => !hit.includes(r));
          return hit;
        }
        if (op === "insert") {
          rows(table).push(added);
          return [added];
        }
        return matching();
      };
      const q = {
        select(_columns, options) {
          head = !!options?.head;
          return q;
        },
        eq: (c, v) => (filters.push((r) => r[c] === v), q),
        is: (c, v) => (filters.push((r) => (r[c] ?? null) === v), q),
        gt: (c, v) => (filters.push((r) => r[c] > v), q),
        lt: (c, v) => (filters.push((r) => r[c] < v), q),
        order: () => q,
        limit: () => q,
        update: (values) => ((op = "update"), (patch = values), q),
        delete: () => ((op = "delete"), q),
        insert: (values) => ((op = "insert"), (added = { id: `00000000-0000-4000-8000-${String(rows(table).length).padStart(12, "0")}`, created_at: new Date().toISOString(), ...values }), q),
        async maybeSingle() {
          return { data: run()[0] ?? null, error: null };
        },
        async single() {
          const data = run()[0];
          return { data: data ?? null, error: data ? null : { message: "none" } };
        },
        then(resolve) {
          const data = run();
          resolve(head ? { count: data.length, error: null } : { data, count: data.length, error: null });
        },
      };
      return q;
    },
  };
}
const signIn = (db, user = { email: "sam@example.com", name: "Sam", userId: "account-1" }) => {
  const imports = {
    "server-only": {},
    "node:crypto": { createHash, randomBytes },
  };
  const helpers = load("lib/robot-logs/sign-in.ts", imports);
  const a = access(false, "", db);
  const shared = { "@/lib/supabase": { supabaseAdmin: () => db }, "@/lib/robot-logs/access": a, "@/lib/robot-logs/sign-in": helpers };
  return {
    helpers,
    access: a,
    authorize: load("app/api/robot-logs/authorize/route.ts", { ...shared, "@/lib/work-auth": { getWorkUser: async () => user } }),
    token: load("app/api/robot-logs/token/route.ts", shared),
    session: load("app/api/robot-logs/session/route.ts", shared),
  };
};
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r2wlZtE5WFFPGk";
// The same pair Mayhem's Rust test (team_auth.rs) checks.
const CHALLENGE = "-il2H7gJJZHEmWvRTRAe3jv72DGEdp-447n8xllGyLs";
const REDIRECT = "http://127.0.0.1:49152/callback";
const jsonPost = (url, body, headers = {}) =>
  new Request(url, { method: "POST", headers, body: JSON.stringify(body) });

test("Mayhem sign-in only returns codes to a loopback callback, bound to an S256 challenge", () => {
  const { helpers } = signIn(memoryDB());
  assert.equal(helpers.s256(VERIFIER), CHALLENGE);
  assert.equal(helpers.verifierMatches(VERIFIER, CHALLENGE), true);
  assert.equal(helpers.verifierMatches(VERIFIER.slice(1), CHALLENGE), false);
  assert.equal(helpers.verifierMatches("short", helpers.s256("short")), false, "RFC 7636 verifiers are 43+ characters");
  assert.equal(helpers.loopbackRedirect(REDIRECT), REDIRECT);
  for (const bad of [
    "http://localhost:49152/callback",
    "https://127.0.0.1:49152/callback",
    "http://127.0.0.1:49152/callback?x=1",
    "http://127.0.0.1:49152/other",
    "http://127.0.0.1:80/callback",
    "http://127.0.0.1.attacker.test:49152/callback",
    "https://attacker.test/callback",
  ])
    assert.equal(helpers.loopbackRedirect(bad), null, bad);
  assert.equal(helpers.deviceName("  Pit\nlaptop "), "Pitlaptop");
  assert.equal(helpers.deviceName("   "), null);
});

test("Mayhem approval checks the browser's exact host and port when Next normalizes the loopback URL", async () => {
  const { authorize } = signIn(memoryDB());
  const cancel = (origin) => authorize.POST(jsonPost(
    "http://localhost:3100/api/robot-logs/authorize",
    { approve: false, state: "s".repeat(32), redirectUri: REDIRECT },
    { host: "127.0.0.1:3100", origin },
  ));
  assert.equal((await cancel("http://127.0.0.1:3100")).status, 200);
  for (const origin of ["http://localhost:3100", "http://127.0.0.1:3101", "https://127.0.0.1:3100", "null"])
    assert.equal((await cancel(origin)).status, 403);
});

test("a signed-in teammate approves Mayhem; the code works once, with the right verifier, for five minutes", async () => {
  const sam = { email: "sam@example.com", user_id: "account-1", disabled: false };
  const db = memoryDB({ robot_log_devices: [], work_access: [sam] });
  const routes = signIn(db);
  const approve = (extra = {}, headers = {}) =>
    routes.authorize.POST(
      jsonPost("https://tools.test/api/robot-logs/authorize", { approve: true, dashboards: true, state: "s".repeat(32), codeChallenge: CHALLENGE, codeChallengeMethod: "S256", redirectUri: REDIRECT, device: "Mayhem on Pit laptop", ...extra }, headers),
    );
  // Cross-site, bearer and malformed requests are refused before anything is stored.
  assert.equal((await approve({}, { origin: "https://attacker.test" })).status, 403);
  assert.equal((await approve({}, { authorization: "Bearer mhm_" + "x".repeat(43) })).status, 403);
  assert.equal((await approve({ redirectUri: "https://attacker.test/callback" })).status, 400);
  assert.equal((await approve({ codeChallengeMethod: "plain" })).status, 400);
  assert.equal(db.tables.robot_log_auth_codes, undefined);
  const signedOut = load("app/api/robot-logs/authorize/route.ts", {
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": routes.access,
    "@/lib/robot-logs/sign-in": routes.helpers,
    "@/lib/work-auth": { getWorkUser: async () => null },
  });
  assert.equal((await signedOut.POST(jsonPost("https://tools.test/x", {}))).status, 401);

  // Cancel sends Mayhem an error, not a code.
  const denied = await (await approve({ approve: false })).json();
  assert.equal(new URL(denied.redirect).searchParams.get("error"), "access_denied");
  assert.equal(new URL(denied.redirect).searchParams.get("code"), null);

  const { redirect } = await (await approve()).json();
  const back = new URL(redirect);
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "s".repeat(32));
  const code = back.searchParams.get("code");
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  const [stored] = db.tables.robot_log_auth_codes;
  assert.ok(!JSON.stringify(stored).includes(code), "only the code's hash is stored");
  assert.ok(Date.parse(stored.expires_at) - Date.now() <= 5 * 60 * 1000);

  const exchange = (body) => routes.token.POST(jsonPost("https://tools.test/api/robot-logs/token", { code, codeVerifier: VERIFIER, redirectUri: REDIRECT, ...body }));
  assert.equal((await exchange({ redirectUri: "http://127.0.0.1:50000/callback" })).status, 400);
  // That wrong attempt burned the code: it is single-use, right or wrong.
  assert.equal((await exchange({})).status, 400);

  // A fresh approval, exchanged properly, gives a revocable robot-logs token.
  const fresh = new URL((await (await approve()).json()).redirect).searchParams.get("code");
  const wrongVerifier = await routes.token.POST(jsonPost("https://tools.test/x", { code: fresh, codeVerifier: "x".repeat(43), redirectUri: REDIRECT }));
  assert.equal(wrongVerifier.status, 400);
  const third = new URL((await (await approve()).json()).redirect).searchParams.get("code");
  const granted = await routes.token.POST(jsonPost("https://tools.test/x", { code: third, codeVerifier: VERIFIER, redirectUri: REDIRECT }));
  assert.equal(granted.status, 200);
  const grant = await granted.json();
  assert.match(grant.token, /^mhm_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual({ ...grant.account }, { name: "Sam", email: "sam@example.com" });
  assert.equal(grant.scope, "robot-logs dashboards");
  const device = db.tables.robot_log_devices.at(-1);
  assert.equal(device.kind, "sign-in");
  assert.equal(device.created_by, "sam@example.com");
  assert.equal(device.dashboard_user_id, "account-1");
  assert.equal(device.token_hash, createHash("sha256").update(grant.token).digest("hex"));
  assert.equal((await routes.token.POST(jsonPost("https://tools.test/x", { code: third, codeVerifier: VERIFIER, redirectUri: REDIRECT }))).status, 400, "used once");

  // The token reads the library like any device; Mayhem's Sign out revokes it.
  assert.equal((await routes.access.uploadAuth(bearer(grant.token))).kind, "device");
  const who = await (await routes.session.GET(bearer(grant.token))).json();
  assert.equal(who.device.name, "Mayhem on Pit laptop");
  assert.equal(who.account.email, "sam@example.com");
  // Removing Sam from the team stops the laptop too, until they're back.
  sam.disabled = true;
  assert.equal(await routes.access.uploadAuth(bearer(grant.token)), null);
  sam.disabled = false;
  assert.equal((await routes.session.DELETE(new Request("https://tools.test/x", { method: "DELETE", headers: { authorization: "Bearer " + grant.token } }))).status, 200);
  assert.equal(await routes.access.uploadAuth(bearer(grant.token)), null);
  assert.equal((await routes.session.GET(bearer(grant.token))).status, 401);
});

test("expired approval codes are refused", async () => {
  const db = memoryDB({ robot_log_devices: [] });
  const routes = signIn(db);
  const { code, hash } = routes.helpers.newCode();
  db.tables.robot_log_auth_codes = [
    { code_hash: hash, code_challenge: CHALLENGE, redirect_uri: REDIRECT, device_name: "x", email: "e", name: "n", expires_at: new Date(Date.now() - 1000).toISOString(), used_at: null },
  ];
  assert.equal((await routes.token.POST(jsonPost("https://tools.test/x", { code, codeVerifier: VERIFIER, redirectUri: REDIRECT }))).status, 400);
  assert.equal(db.tables.robot_log_devices.length, 0);
});

test("uploads are limited by their stored size and gzipped copies are expected at that size", async () => {
  const limited = routesFor();
  const big = await limited.POST(post({ ...metadata, size: 200 * 1024 * 1024, encoding: "gzip", storedSize: 60 * 1024 * 1024 }));
  assert.equal(big.status, 413);
  assert.match((await big.json()).error, /keeps uploads under 50\.0 MB/);
  assert.equal(limited.counts().signed, 0);
  // 200 MB that compacts and compresses to 4 MB is fine.
  const ok = await routesFor().POST(post({ ...metadata, size: 12, encoding: "gzip", storedSize: 20, sourceSha256: "f".repeat(64), sourceSize: 200 * 1024 * 1024 }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).compressed, true);
  assert.equal((await routesFor().POST(post({ ...metadata, encoding: "gzip" }))).status, 400, "gzip uploads give their stored size");
  const a = access();
  assert.equal(a.maxStoredBytes({ ROBOT_LOG_MAX_STORED_MB: "20" }), 20 * 1024 * 1024);
  assert.equal(a.maxStoredBytes({ ROBOT_LOG_MAX_STORED_MB: "9999" }), 250 * 1024 * 1024);
  assert.equal(a.maxStoredBytes({}), 50 * 1024 * 1024);
});

test("stored recordings open whether gzipped or plain, and damaged or huge archives are refused", async () => {
  const gzip = load("lib/robot-logs/gzip.ts", {}, { Blob, DecompressionStream, CompressionStream });
  const wpilog = new TextEncoder().encode("WPILOG" + "\u0000".repeat(6) + "a recording ".repeat(500));
  const packed = await gzip.packLog(new Blob([wpilog]));
  assert.ok(packed.size < wpilog.length / 10);
  const bytes = await packed.arrayBuffer();
  assert.equal(gzip.isGzip(new Uint8Array(bytes)), true);
  assert.deepEqual(new Uint8Array(await gzip.unpackLog(bytes)), wpilog);
  assert.deepEqual(new Uint8Array(await gzip.unpackLog(wpilog.buffer)), wpilog, "plain WPILOGs pass through");
  await assert.rejects(() => gzip.unpackLog(bytes.slice(0, bytes.byteLength - 10)), /damaged/);
});

const dashboard = load("lib/robot-logs/dashboard.ts", {});
const layout = { id: "dash-ab", name: "Main", root: { type: "pane", pane: "pane-a" }, panes: { "pane-a": { id: "pane-a", kind: "graph", signals: [{ id: "Voltage" }] } } };
test("Studio validates a bounded view tree and rejects dangling or duplicate panes", () => {
  assert.equal(dashboard.isDashboard(layout), true);
  assert.equal(dashboard.isDashboard({ ...layout, panes: {} }), false);
  assert.equal(dashboard.isDashboard({ ...layout, root: { type: "split", dir: "row", sizes: [0.5,0.5], children: [layout.root,layout.root] } }), false);
  assert.equal(dashboard.isDashboard({ ...layout, panes: { "pane-a": { ...layout.panes["pane-a"], kind: "unknown" } } }), false);
});

test("dashboard saves enforce team access, owner and revision, including conflicts", async () => {
  let user = null;
  const filters = {};
  const query = {
    update: () => query,
    eq: (key, value) => { filters[key] = value; return query; },
    select: () => query,
    maybeSingle: () => ({ data: null, error: null }),
  };
  const api = load("app/api/robot-logs/dashboards/route.ts", {
    "@/lib/work-auth": { getWorkUser: async () => user },
    "@/lib/supabase": { supabaseAdmin: () => ({ from: () => query }) },
    "@/lib/robot-logs/access": { hashToken: () => "hash" },
    "@/lib/robot-logs/dashboard": dashboard,
  });
  const id = "11111111-1111-1111-1111-111111111111";
  const save = (headers = {}) => api.POST(new Request("https://team.example/api/robot-logs/dashboards", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ action: "save", layout, revision: 7, id, owner_id: "someone-else" }),
  }));
  assert.equal((await save()).status, 401);
  user = { role: "viewer", userId: "owner" };
  assert.equal((await save()).status, 403);
  user.role = "member";
  assert.equal((await save({ origin: "https://elsewhere.example" })).status, 401);
  assert.equal((await save({ authorization: "Bearer shared-upload" })).status, 401);
  assert.equal((await save()).status, 409);
  assert.deepEqual(filters, { id, owner_id: "owner", revision: 7 });
});

test("same-origin checks use the host the browser addressed, and still refuse other sites", () => {
  const { sameOrigin } = access();
  // `next start` builds request.url from its own hostname, not the address the browser used.
  const req = (origin, headers = {}) =>
    new Request("http://localhost:3100/api/robot-logs", { method: "POST", headers: { ...(origin ? { origin } : {}), ...headers } });
  assert.equal(sameOrigin(req(null)), true, "no Origin: not a browser page");
  assert.equal(sameOrigin(req("http://127.0.0.1:3100", { host: "127.0.0.1:3100" })), true);
  assert.equal(sameOrigin(req("https://3256tools.vercel.app", { host: "internal:3000", "x-forwarded-host": "3256tools.vercel.app" })), true);
  assert.equal(sameOrigin(req("https://attacker.test", { host: "127.0.0.1:3100" })), false);
  assert.equal(sameOrigin(req("https://attacker.test", { host: "x", "x-forwarded-host": "3256tools.vercel.app" })), false);
  assert.equal(sameOrigin(req("not a url", { host: "127.0.0.1:3100" })), false);
  // Without a Host header it falls back to request.url.
  assert.equal(sameOrigin(req("http://localhost:3100")), true);
  assert.equal(sameOrigin(req("http://127.0.0.1:3100")), false);
});

test("reads the match state from a log WPILib 2027 wrote (one packed ControlWord, not DS:enabled)", () => {
  // Written by WPILib 2027.1-1.0-beta's DataLogManager in a simulated robot: 1 s of auto, then 0.5 s of teleop.
  const globals = { Math, Number, Array, Map, Set, Object, JSON, BigInt, DataView, Uint8Array, TextDecoder, Error };
  const analysis = load("lib/robot-logs/core/analysis.ts", {}, globals);
  const { parseWPILog } = load("lib/robot-logs/core/wpilog.ts", { "./analysis": analysis }, globals);
  const file = new Uint8Array(fs.readFileSync("tests/fixtures/wpilib-2027-beta1.wpilog"));
  const { enabled, auto } = analysis.modeChannels(parseWPILog(file.buffer, "m.wpilog"));
  const at = (channel, time) => analysis.valueAt(channel, time);
  assert.deepEqual([0.5, 1.2, 1.52].map((t) => at(enabled, t)), [true, true, false]);
  assert.deepEqual([0.5, 1.2].map((t) => at(auto, t)), [true, false]);
});
