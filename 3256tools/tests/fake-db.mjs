import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '..');

/**
 * Runs an app file with the app files it imports, for tests. `stubs` replaces imports by the name
 * they're written with; everything else is the real thing.
 */
export function loadApp(file, stubs = {}, globals = {}) {
  const cache = new Map();
  const context = vm.createContext({ console, Error, TypeError, process: { env: {} }, FormData, URL, Response, Headers, setTimeout, clearTimeout, crypto, ...globals });
  const load = (full) => {
    if (cache.has(full)) return cache.get(full).exports;
    const loaded = { exports: {} };
    cache.set(full, loaded);
    const js = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
      fileName: full,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const requireFrom = createRequire(full);
    const find = (name) => {
      if (name in stubs) return stubs[name];
      const base = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(full), name) : null;
      const hit = base && [base, `${base}.ts`, `${base}.tsx`].find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
      return hit ? load(hit) : requireFrom(name);
    };
    vm.runInContext(`(function (module, exports, require) {${js}\n})`, context, { filename: full })(loaded, loaded.exports, find);
    return loaded.exports;
  };
  return load(path.join(root, file));
}

const compare = (a, b) => (a === b ? 0 : a === null || a === undefined ? 1 : b === null || b === undefined ? -1 : a < b ? -1 : 1);

/**
 * An in-memory stand-in for the Supabase client. Like the real one it returns at most 1,000 rows per
 * request without saying so, and returns rows that tie in the requested order in no fixed order.
 * Rows get created_at and updated_at as the triggers would. `fail({ table, op, values })` may return
 * an error for a request, or change the tables first to act as someone else saving at that moment.
 */
export function fakeDb(tables, { fail = () => null } = {}) {
  let nextId = 1;
  let clock = 0;
  const requests = [];
  const from = (table) => {
    const rows = (tables[table] ??= []);
    const q = { op: 'select', filters: [], orders: [], from: 0, to: Infinity, values: null, one: null, returns: false };
    const read = (row, column) => {
      const [name, key] = column.split('->>');
      return key ? row[name]?.[key] : row[name];
    };
    const run = () => {
      requests.push({ table, op: q.op, values: q.values });
      const error = fail({ table, op: q.op, values: q.values });
      if (error) return { data: null, error };
      const match = rows.filter((row) => q.filters.every((f) => f(row)));
      let out = match;
      const now = new Date(clock = Math.max(clock + 1, Date.now())).toISOString(); // never the same twice, as in Postgres
      if (q.op === 'insert') {
        out = [q.values].flat().map((v) => ({ id: `new-${nextId++}`, created_at: now, updated_at: now, ...structuredClone(v) }));
        rows.push(...out);
      } else if (q.op === 'update') for (const row of match) Object.assign(row, structuredClone(q.values), 'updated_at' in row ? { updated_at: now } : {});
      else if (q.op === 'delete') for (const row of match) rows.splice(rows.indexOf(row), 1);
      else {
        out = match.map((row) => [Math.random(), row]).sort((a, b) => a[0] - b[0]).map(([, row]) => row);
        out.sort((a, b) => q.orders.reduce((n, [c, up]) => n || compare(read(a, c), read(b, c)) * (up ? 1 : -1), 0));
        out = out.slice(q.from, Math.min(q.to + 1, q.from + 1000));
      }
      if (q.op !== 'select' && !q.returns) return { data: null, error: null };
      const data = structuredClone(out);
      if (!q.one) return { data, error: null };
      if (data.length === 1 || (q.one === 'maybe' && !data.length)) return { data: data[0] ?? null, error: null };
      return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
    };
    const set = (change) => (...args) => (change(...args), query);
    const filter = (test) => set((column, value) => q.filters.push((row) => test(read(row, column), value)));
    const write = (op) => set((values) => Object.assign(q, { op, values: values ?? null }));
    const query = {
      select: set(() => { q.returns = true; }),
      insert: write('insert'), update: write('update'), delete: write('delete'),
      eq: filter((a, b) => a === b), neq: filter((a, b) => a !== b), is: filter((a, b) => (a ?? null) === b),
      in: filter((a, b) => b.includes(a)),
      // no wildcards: only an escaped, exact name
      ilike: filter((a, b) => a?.toLowerCase() === b.replace(/\\(.)/g, '$1').toLowerCase()),
      gte: filter((a, b) => Date.parse(a) >= Date.parse(b)), lt: filter((a, b) => Date.parse(a) < Date.parse(b)), lte: filter((a, b) => Date.parse(a) <= Date.parse(b)),
      order: set((column, o) => q.orders.push([column, o?.ascending !== false])),
      range: set((a, b) => Object.assign(q, { from: a, to: b })), limit: set((n) => { q.to = q.from + n - 1; }),
      single: set(() => { q.one = 'one'; }), maybeSingle: set(() => { q.one = 'maybe'; }),
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  };
  return { from, tables, requests };
}
