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
  });
  return loaded.exports;
}
const { parseWPILog, DEFAULT_MAX_SAMPLES } = load("lib/robot-logs/core/wpilog.ts");
const { analyze } = load("lib/robot-logs/core/analysis.ts");
const version = load("lib/robot-logs/core/version.ts");
const cache = load("lib/robot-logs/cache.ts", { "@/lib/robot-logs/core/version": version });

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
