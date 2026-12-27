import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import ts from 'typescript';
import { loadApp } from './fake-db.mjs';
import { createRequire } from 'node:module';
import { ESLint } from 'eslint';
const importDependency = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: root });
const RULE = '3256tools/page-needs-user';

/** Whether the page rule complains about `code` saved as `file`. */
async function flagged(code, file = 'app/(app)/sample/page.tsx') {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  assert.ok(!result.messages.some((m) => m.fatal), result.messages[0]?.message);
  return result.messages.some((m) => m.ruleId === RULE);
}
const page = (body) => `export default async function Page(props) {\n${body}\n}`;

test('lint fails a signed-in page that does not await requirePageUser first', async () => {
  const bad = {
    'no check': page('const rows = await read(); return <p>{rows}</p>;'),
    'not async': 'export default function Page() { return <p />; }',
    'arrow with no body': 'const Page = async () => <p />; export default Page;',
    'check not awaited': page('requirePageUser(); return <p />;'),
    'check after a read': page('const rows = await read(); await requirePageUser(); return <p>{rows}</p>;'),
    'check after a return': page('if (props.x) return <p />; await requirePageUser(); return <p />;'),
    'check only sometimes': page('if (props.x) await requirePageUser(); return <p />;'),
    'redirect swallowed': page('try { await requirePageUser(); } catch {} return <p />;'),
    'rejection swallowed': page('await Promise.allSettled([requirePageUser(), read()]); return <p />;'),
    'check in a second batch': page('const [a] = await Promise.all([read()]); await Promise.all([requirePageUser()]); return <p>{a}</p>;'),
    'open metadata': `export async function generateMetadata() { return { title: await read() }; }\n${page('await requirePageUser(); return <p />;')}`,
  };
  for (const [name, code] of Object.entries(bad)) assert.equal(await flagged(code), true, name);
  const layout = 'export default async function Layout({ children }) { const user = await getWorkUser(); return <main>{children}{user}</main>; }';
  assert.equal(await flagged(layout, 'app/(app)/sample/layout.tsx'), true);
  assert.equal(await flagged(bad['no check'], 'app/(app)/sample/[id]/page.tsx'), true);
  assert.equal(await flagged(bad['no check'], 'app/login/page.tsx'), false, 'pages outside app/(app) are not covered');
});

test('lint accepts the ways a page may check for its user', async () => {
  const good = {
    alone: page('const user = await requirePageUser(); return <p>{user.name}</p>;'),
    'with the reads': page('const [, rows] = await Promise.all([requirePageUser(), read()]); return <p>{rows}</p>;'),
    'after the params': page('const { id } = await props.params; const sp = await props.searchParams; await requirePageUser(); return <p>{id}{sp.x}</p>;'),
    'after plain code': page('const at = Date.now(); const f = () => { return 1; }; await requirePageUser(); return <p>{at}{f()}</p>;'),
    'named arrow': 'const Page = async () => { await requirePageUser(); return <p />; }; export default Page;',
  };
  for (const [name, code] of Object.entries(good)) assert.equal(await flagged(code), false, name);
});

test('every page and layout under app/(app) passes the check', async () => {
  const files = fs.globSync('app/(app)/**/{page,layout}.tsx', { cwd: root });
  assert.ok(files.length >= 35, `found ${files.length}`);
  for (const file of files) assert.equal(await flagged(fs.readFileSync(path.join(root, file), 'utf8'), file), false, file);
});

test('requirePageUser sends anyone without an approved account to /login', async () => {
  const load = (user, access) => {
    const loaded = { exports: {} };
    const js = ts.transpileModule(fs.readFileSync(path.join(root, 'lib/work-auth.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const query = { select: () => query, eq: () => query, single: async () => ({ data: access, error: null }) };
    const imports = {
      'server-only': {},
      react: { cache: (fn) => fn },
      'next/headers': { cookies: async () => ({ getAll: () => [], set() {} }) },
      'next/navigation': { redirect: (to) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }); } },
      './work-cookie': { WORK_COOKIE_OPTIONS: {} },
      './attendance-leads': loadApp('lib/attendance-leads.ts'),
      './supabase': { supabaseAdmin: () => ({ from: () => query }) },
      '@supabase/ssr': { createServerClient: () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) },
    };
    vm.runInNewContext(js, { module: loaded, exports: loaded.exports, process: { env: {} }, require: (n) => imports[n] ?? importDependency(n) });
    return loaded.exports.requirePageUser;
  };
  const google = { id: 'u1', email: 'a@example.com', email_confirmed_at: 'x', identities: [{ provider: 'google' }] };
  await assert.rejects(load(null, null)(), { to: '/login' });
  await assert.rejects(load(google, null)(), { to: '/login' }, 'signed in, but not on the team');
  const user = await load(google, { role: 'viewer', member_id: 'm1', member: { title: 'Ada', kind: 'member' } })();
  assert.equal(user.name, 'Ada');
});
