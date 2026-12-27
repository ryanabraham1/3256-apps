import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { matchLog } from "./match-log.mjs";

function load(file, imports = {}) {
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
    TextDecoder,
    TextEncoder,
    URL,
    Request,
    Response,
  });
  return loaded.exports;
}
const { parseWPILog, DEFAULT_MAX_SAMPLES } = load("lib/robot-logs/core/wpilog.ts");
const { analyze } = load("lib/robot-logs/core/analysis.ts");
const version = load("lib/robot-logs/core/version.ts");
const cache = load("lib/robot-logs/cache.ts", { "@/lib/robot-logs/core/version": version });
const shared = load("lib/robot-logs/shared.ts", { "@/lib/robot-logs/core/version": version });
const { currentBreakdown } = load("lib/robot-logs/core/analysis.ts");

const total = (r) => r.channels.reduce((n, c) => n + c.samples.length, 0);
const named = (r, name) => r.channels.find((c) => c.name === name);

test("a full 152 s, 481-signal, 50 Hz match log (about 3.9M samples) is analyzed instead of refused", () => {
  const log = matchLog(152, 481);
  assert.equal(log.signals, 481);
  // Over the 2 million samples that used to fail with "exceeds the current 2 million sample limit".
  assert.ok(log.fullSamples > DEFAULT_MAX_SAMPLES);
  const recording = parseWPILog(log.buffer, "match.wpilog");
  assert.ok(Math.abs(recording.duration - 151.98) < 0.01);
  assert.ok(total(recording) <= DEFAULT_MAX_SAMPLES * 1.25);
  assert.match(recording.warnings.join(" "), /Large recording/);
  assert.doesNotMatch(recording.warnings.join(" "), /Partial analysis/);
  assert.equal(named(recording, "/SystemStats/BatteryVoltage").samples.length, 7600);
  assert.equal(named(recording, "/RealOutputs/Mech0/SupplyCurrentAmps").sourceSamples, 7600);
  const analysis = analyze(recording);
  assert.ok(Math.abs(analysis.power.minVoltage - 6.8) < 1e-9);
  assert.ok(Math.abs(analysis.power.peakCurrent - 180) < 1e-9);
  assert.ok(analysis.findings.length > 0);

  // The team's shared summary of the same match: small, and it still shows the sag, the spike and every finding.
  const breakdown = currentBreakdown(recording, analysis.mapping.current, 24, analysis.mapping.deviceCurrents);
  const summary = JSON.parse(JSON.stringify(shared.buildSummary(recording, analysis, breakdown)));
  const bytes = Buffer.byteLength(JSON.stringify(summary));
  assert.ok(bytes < 120 * 1024, `summary is ${bytes} bytes`);
  assert.ok(bytes < shared.MAX_SUMMARY_BYTES);
  assert.ok(shared.validSummary(summary));
  const lite = shared.fromSummary(summary);
  assert.equal(lite.recording.channels.length, recording.channels.length);
  assert.equal(lite.analysis.findings.length, analysis.findings.length);
  const voltage = lite.recording.channels.find((c) => c.name === analysis.mapping.voltage);
  const current = lite.recording.channels.find((c) => c.name === analysis.mapping.current);
  assert.ok(voltage.samples.length <= 800 && voltage.samples.length > 300);
  assert.equal(Math.min(...voltage.samples.map((x) => x.value)), 6.8);
  assert.equal(Math.max(...current.samples.map((x) => x.value)), 180);
  assert.equal(voltage.samples.find((x) => x.value === 6.8).time, 100);
  assert.deepEqual({ ...shared.verdictOf(summary) }, {
    errors: analysis.findings.filter((f) => f.severity === "error").length,
    warnings: analysis.findings.filter((f) => f.severity === "warning").length,
    minVoltage: analysis.power.minVoltage,
    duration: recording.duration,
  });
});

test("structs whose schema only NetworkTables published are decoded", () => {
  // Entry ids 1 (the schema) and 2 (the struct), one record each.
  const text = new TextEncoder();
  const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const str = (s) => [...u32(text.encode(s).length), ...text.encode(s)];
  const record = (id, payload) => [0x7f, ...u32(id), ...u32(payload.length), ...u32(0), ...u32(0), ...payload];
  const start = (id, name, type) => record(0, [0, ...u32(id), ...str(name), ...str(type), ...u32(0)]);
  const bytes = new Uint8Array([
    ...text.encode("WPILOG"), 0, 1, ...u32(0),
    ...start(1, "NT:/.schema/struct:Target", "structschema"), ...record(1, [...text.encode("double yaw;double pitch")]),
    ...start(2, "NT:/Vision/Target", "struct:Target"), ...record(2, [...new Uint8Array(new Float64Array([12, -3]).buffer)]),
  ]);
  const { channels } = parseWPILog(bytes.buffer, "nt.wpilog");
  assert.equal(channels.find((c) => c.name === "NT:/Vision/Target/yaw")?.samples[0].value, 12);
  assert.equal(channels.find((c) => c.name === "NT:/Vision/Target/pitch")?.samples[0].value, -3);
});

test("shared summaries from another analysis version, or malformed ones, are refused", () => {
  const recording = parseWPILog(matchLog(4, 20).buffer, "tiny.wpilog");
  const analysis = analyze(recording);
  const summary = JSON.parse(JSON.stringify(shared.buildSummary(recording, analysis, [])));
  assert.ok(shared.validSummary(summary));
  assert.equal(shared.validSummary({ ...summary, version: "old.1" }), false);
  assert.equal(shared.validSummary({ ...summary, plots: [{ name: "x", type: "double", t: [1, 2], v: [1] }] }), false);
  assert.equal(shared.validSummary({ ...summary, analysis: { ...summary.analysis, findings: [{ severity: "info" }] } }), false);
  assert.equal(shared.validSummary(null), false);
});

test("the shared analysis API: team only, current version only, first save wins, unknown logs refused", async () => {
  const hash = "c".repeat(64);
  const recording = parseWPILog(matchLog(4, 20).buffer, "tiny.wpilog");
  const summary = JSON.parse(JSON.stringify(shared.buildSummary(recording, analyze(recording), [])));
  const rows = new Map(),
    upserts = [];
  let logReady = true;
  const db = {
    from(table) {
      const filters = {};
      const q = {
        select: () => q,
        eq: (k, v) => ((filters[k] = v), q),
        maybeSingle: async () => {
          if (table === "robot_logs") return { data: logReady ? { sha256: filters.sha256 } : null, error: null };
          const row = rows.get(`${filters.sha256}|${filters.version}`);
          return { data: row ? { summary: row.summary } : null, error: null };
        },
        upsert: async (row, options) => {
          upserts.push(options);
          const key = `${row.sha256}|${row.version}`;
          if (!(options.ignoreDuplicates && rows.has(key))) rows.set(key, row);
          return { error: null };
        },
      };
      return q;
    },
  };
  let authed = true;
  const route = load("app/api/robot-logs/[id]/analysis/route.ts", {
    "@/lib/supabase": { supabaseAdmin: () => db },
    "@/lib/robot-logs/access": {
      readAuth: async () => authed,
      validHash: (h) => /^[a-f0-9]{64}$/.test(h),
      smallJSON: async (request, limit) => {
        const text = await request.text();
        if (text.length > limit) throw new Error("too big");
        return JSON.parse(text);
      },
    },
    "@/lib/robot-logs/shared": shared,
  });
  const params = { params: Promise.resolve({ id: hash }) };
  const url = (v = shared.SHARED_VERSION) => `https://tools.test/api/robot-logs/${hash}/analysis?v=${v}`;
  const post = (body) => route.POST(new Request(url(), { method: "POST", body: JSON.stringify(body) }), params);

  assert.equal((await route.GET(new Request(url()), params)).status, 404, "nothing shared yet");
  assert.equal((await route.GET(new Request(url("old.1")), params)).status, 409, "a stale page is told to reload");
  assert.equal((await post({ ...summary, version: "old.1" })).status, 400);
  assert.equal((await post(summary)).status, 200);
  const first = await route.GET(new Request(url()), params);
  assert.equal(first.status, 200);
  assert.match(first.headers.get("cache-control"), /immutable/);
  assert.deepEqual((await first.json()).summary, summary);
  // A second save for the same version doesn't replace the first.
  assert.equal((await post({ ...summary, name: "other.wpilog" })).status, 200);
  assert.equal((await (await route.GET(new Request(url()), params)).json()).summary.name, summary.name);
  assert.ok(upserts.every((o) => o.ignoreDuplicates));
  // Only logs in the library, only signed-in teammates or devices.
  logReady = false;
  assert.equal((await post(summary)).status, 404);
  authed = false;
  assert.equal((await route.GET(new Request(url()), params)).status, 401);
  assert.equal((await post(summary)).status, 401);
});

test("saved analyses round-trip exactly and are ignored once the parser or analysis code changes", () => {
  const log = matchLog(20, 60);
  const recording = parseWPILog(log.buffer, "short.wpilog");
  const analysis = analyze(recording);
  const hash = "a".repeat(64);
  const entry = cache.packEntry(hash, { recording, analysis }, 1);
  assert.equal(entry.version, version.CORE_VERSION);
  assert.equal(entry.samples, total(recording));
  // Structured clone is what IndexedDB stores.
  const restored = cache.unpackEntry(structuredClone(entry));
  // Compared as text: a deepEqual failure on ~70k samples would build a diff of hundreds of MB.
  assert.ok(JSON.stringify(restored) === JSON.stringify({ recording, analysis }), "restored parse differs from the original");
  assert.equal(typeof restored.recording.channels.find((c) => c.type === "boolean").samples[0].value, "boolean");
  assert.equal(cache.unpackEntry({ ...entry, version: "older" }), undefined);
  assert.equal(cache.unpackEntry(undefined), undefined);
});

test("the cache keeps the newest logs within its limits and drops entries from older code first", () => {
  const { entries, samples } = cache.CACHE_LIMITS;
  const v = version.CORE_VERSION;
  const meta = Array.from({ length: entries + 2 }, (_, i) => ({ hash: `h${i}`, version: v, savedAt: i, samples: 1 }));
  assert.deepEqual([...cache.evictions(meta)].sort(), ["h0", "h1"]);
  assert.deepEqual([...cache.evictions([{ hash: "old", version: "x", savedAt: 9, samples: 1 }, { hash: "new", version: v, savedAt: 1, samples: 1 }])], ["old"]);
  // The newest always stays, even alone over the sample limit; older ones go once the total is over.
  assert.deepEqual([...cache.evictions([{ hash: "big", version: v, savedAt: 2, samples: samples - 1 }, { hash: "b", version: v, savedAt: 1, samples: 2 }])], ["b"]);
});
