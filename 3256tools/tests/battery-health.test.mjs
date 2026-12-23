import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}) {
  const mod = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: (n) => imports[n] });
  return mod.exports;
}
const types = load('lib/types.ts');
const { computeHealth, grabFrom, sortReady } = load('lib/health.ts', { './types': types, './cba': load('lib/cba.ts'), './format': load('lib/format.ts', { './types': types }) });

const now = new Date('2026-12-01T12:00:00Z');
const settings = types.DEFAULT_SETTINGS;
const ago = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
const event = (type, days, data) => ({ id: `${type}-${days}`, battery_id: 'b', type, occurred_at: ago(days), data });
const battery = (name, extra = {}) => ({ id: name, name, status: 'active', state: 'ready', state_changed_at: ago(1), capacity_ah: 18, cycle_count: 10, ...extra });
const ready = (name, events, extra) => {
  const b = battery(name, extra);
  return { battery: b, health: computeHealth(b, events, settings, now) };
};
const beak = (ir) => event('beak_test', 1, { internal_resistance_mohm: ir, voltage: 12.8 });
const names = (list) => Array.from(list, (i) => i.battery.name);

test('a battery that failed its load test is never the one to grab while another is ready', () => {
  const failed = ready('Failed', [beak(settings.ir_warn_mohm - 3), event('load_test', 1, { loaded_voltage: 9, held_10s: false })]);
  const good = ready('Good', [beak(settings.ir_warn_mohm + 0.5)]);
  assert.equal(failed.health.irTier, 'comp');
  assert.equal(good.health.irTier, 'reserve');
  assert.deepEqual(names(sortReady([failed, good])), ['Good', 'Failed']);
  assert.equal(grabFrom(sortReady([failed, good])).battery.name, 'Good');
  // not even when the good one is still resting
  const resting = { ...good, health: { ...good.health, restRemainingMin: 12 } };
  assert.equal(grabFrom(sortReady([failed, resting])).battery.name, 'Good');
  assert.equal(grabFrom(sortReady([failed])).battery.name, 'Failed');
});

test('the rest of the ready order is unchanged: rested, then IR tier, then score', () => {
  const comp = ready('Comp', [beak(settings.ir_warn_mohm - 1)]);
  const reserve = ready('Reserve', [beak(settings.ir_warn_mohm + 0.5)]);
  const best = ready('Best', [beak(settings.ir_warn_mohm - 4)]);
  const resting = { ...best, battery: battery('Resting'), health: { ...best.health, restRemainingMin: 5 } };
  assert.deepEqual(names(sortReady([resting, reserve, comp, best])), ['Best', 'Comp', 'Reserve', 'Resting']);
});

test('capacity fade compares CBA tests run the same way', () => {
  const legacy = (days, wh) => event('cba_test', days, { measured_ah: wh / 12, measured_wh: wh, test_current_a: 7.5 });
  const cp = (days, wh, power = 380) => event('cba_test', days, { measured_ah: wh / 11, measured_wh: wh, mode: 'cp', test_power_w: power });
  const soh = (...events) => computeHealth(battery('b'), events, settings, now).cbaSoh;
  // the old rig's low-current test says nothing about a 380 W one
  assert.equal(soh(legacy(200, 200), cp(5, 92)), null);
  assert.equal(soh(cp(200, 130, 100), cp(5, 92)), null);
  // the first test at this rate does
  const fade = soh(legacy(300, 200), cp(200, 100), cp(5, 80));
  assert.equal(Math.round(fade.pct), 80);
  assert.equal(fade.firstAt, ago(200));
  assert.equal(Math.round(soh(legacy(200, 200), legacy(5, 150)).pct), 75);
});

test('the voltage shown after a charge is the one read coming off the charger', () => {
  const at = (hours) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const charge = { id: 'c', type: 'charge', occurred_at: at(5), data: { started_at: at(5), ended_at: at(1), resting_voltage_after: 13.1 } };
  // the post-match check that put it on the charger is saved with the same time
  const used = { id: 'u', type: 'usage', occurred_at: at(5), data: { voltage_after: 11.9 } };
  const midCharge = { id: 'm', type: 'beak_test', occurred_at: at(3), data: { voltage: 12.4 } };
  const last = (...events) => computeHealth(battery('B'), events, settings, now).lastVoltage;
  assert.deepEqual({ ...last(used, charge) }, { v: 13.1, at: at(1), source: 'charge' });
  assert.equal(last(charge, used, midCharge).v, 13.1);
  // a check after the charge still wins
  assert.equal(last(charge, { ...midCharge, occurred_at: at(0.5) }).v, 12.4);
});
