import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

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

/** A synthetic full match log shaped like an AdvantageKit robot at 50 Hz (same shape as Mayhem's
 * app/tests/wpilog-match-size.test.ts): `signals` entries logged every 20 ms for `seconds`, mostly noisy doubles,
 * plus setpoints, flags, states, Pose2d structs, the PDH channel-current array, and battery voltage and total
 * current with a sag to 6.8 V and a 180 A spike at t = 100 s. */
function matchLog(seconds, signals) {
  const loops = Math.round(seconds * 50);
  // Payloads are written into scratch buffers and copied into the log at once, so building millions of records
  // doesn't allocate millions of small arrays.
  const one = new Float64Array(1), oneBytes = new Uint8Array(one.buffer);
  const many = new Float64Array(24), manyBytes = new Uint8Array(many.buffer);
  const pose = new Float64Array(3), poseBytes = new Uint8Array(pose.buffer);
  const flag = new Uint8Array(1);
  const AUTO = new TextEncoder().encode("AUTO"), TELE = new TextEncoder().encode("TELE");
  const f64 = (v) => ((one[0] = v), oneBytes);
  const entries = [
    { name: "/SystemStats/BatteryVoltage", type: "double", value: (i) => f64(i === 5000 ? 6.8 : 12.4 - 0.4 * Math.abs(Math.sin(i / 90))) },
    { name: "/PowerDistribution/TotalCurrent", type: "double", value: (i) => f64(i === 5000 ? 180 : 20 + 15 * Math.abs(Math.sin(i / 70))) },
    {
      name: "/PowerDistribution/ChannelCurrent",
      type: "double[]",
      value: (i) => {
        for (let c = 0; c < 24; c++) many[c] = Math.abs(Math.sin(i / 50 + c)) * 3;
        return manyBytes;
      },
    },
  ];
  let samples = 2 + 24;
  for (let n = 0; entries.length < signals; n++) {
    const kind = n % 20;
    if (kind < 11) entries.push({ name: `/RealOutputs/Mech${n}/SupplyCurrentAmps`, type: "double", value: (i) => f64(10 + 5 * Math.sin(i / 13 + n) + ((i * 7919 + n) % 97) / 97) });
    else if (kind < 15) entries.push({ name: `/RealOutputs/Mech${n}/Setpoint`, type: "double", value: (i) => f64(Math.floor(i / 500) * 0.5) });
    else if (kind < 19) entries.push({ name: `/RealOutputs/Mech${n}/AtGoal`, type: "boolean", value: (i) => ((flag[0] = Math.floor(i / 300) % 2), flag) });
    else if (n % 40 === 19) entries.push({ name: `/RealOutputs/Mech${n}/State`, type: "string", value: (i) => (i < 750 ? AUTO : TELE) });
    else {
      entries.push({
        name: `/RealOutputs/Odometry${n}/Pose`,
        type: "struct:Pose2d",
        value: (i) => ((pose[0] = i * 0.001), (pose[1] = 4 + Math.sin(i / 100)), (pose[2] = i * 0.0005), poseBytes),
      });
      samples += 2;
    }
    samples += 1;
  }
  const text = new TextEncoder();
  const starts = entries.map((e, id) => {
    const name = text.encode(e.name), type = text.encode(e.type);
    const payload = new Uint8Array(13 + name.length + type.length + 4);
    const v = new DataView(payload.buffer);
    v.setUint32(1, id + 1, true);
    v.setUint32(5, name.length, true);
    payload.set(name, 9);
    v.setUint32(9 + name.length, type.length, true);
    payload.set(type, 13 + name.length);
    const record = new Uint8Array(8 + payload.length);
    record[0] = 0x31; // 2-byte id, 1-byte size, 4-byte timestamp
    record[3] = payload.length;
    record.set(payload, 8);
    return record;
  });
  const header = new Uint8Array([0x57, 0x50, 0x49, 0x4c, 0x4f, 0x47, 0, 1, 0, 0, 0, 0]);
  const size = header.length + starts.reduce((n, s) => n + s.length, 0) + loops * entries.reduce((n, e) => n + 8 + e.value(0).length, 0);
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  let at = 0;
  for (const c of [header, ...starts]) {
    bytes.set(c, at);
    at += c.length;
  }
  for (let i = 0; i < loops; i++)
    for (let id = 0; id < entries.length; id++) {
      const payload = entries[id].value(i);
      bytes[at] = 0x31;
      view.setUint16(at + 1, id + 1, true);
      bytes[at + 3] = payload.length;
      view.setUint32(at + 4, i * 20_000, true);
      bytes.set(payload, at + 8);
      at += 8 + payload.length;
    }
  return { buffer: bytes.buffer, fullSamples: samples * loops, signals: entries.length };
}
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
