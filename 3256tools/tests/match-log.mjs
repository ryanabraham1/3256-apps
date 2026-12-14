// Shared by tests/robot-logs-large.test.mjs and e2e/robot-logs.test.mjs.

/** A synthetic full match log shaped like an AdvantageKit robot at 50 Hz (same shape as Mayhem's
 * app/tests/wpilog-match-size.test.ts): `signals` entries logged every 20 ms for `seconds`, mostly noisy doubles,
 * plus setpoints, flags, states, Pose2d structs, the PDH channel-current array, and battery voltage and total
 * current with a sag to 6.8 V and a 180 A spike at t = 100 s. */
export function matchLog(seconds, signals) {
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
