/**
 * Copies Mayhem Studio's web build into public/studio/ (committed; see docs/STUDIO.md).
 *   node scripts/vendor-studio.mjs <path to a Mayhem checkout>
 * Builds Studio there (`vite build --config vite.studio.config.ts`), replaces public/studio/ with the result,
 * tells it to use this site's robot-log library, and records which Mayhem commit it came from.
 *
 * The build carries the season 3D field models (public/studio/ascope/). Only their index.json and licence
 * are committed; the models (about 9 MB, gitignored) are fetched again at build time by Mayhem's own
 * script, copied here as scripts/fetch-field-models.mjs (`prebuild`, see docs/STUDIO.md).
 */
import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mayhem = process.argv[2];
if (!mayhem) {
  console.error('Usage: node scripts/vendor-studio.mjs <path to a Mayhem checkout>');
  process.exit(1);
}
const app = path.resolve(mayhem, 'app');
const target = path.resolve('public/studio');
/** What the site gives Studio: its log API (team sign-in cookie), the way back, and where to sign in. */
const HOST_META = [
  '<meta name="mayhem-studio:cloud" content="/api/robot-logs" />',
  '<meta name="mayhem-studio:back" content="/logs|Robot logs" />',
  '<meta name="mayhem-studio:login" content="/login" />',
].join('\n    ');

const git = (...args) => execFileSync('git', ['-C', app, ...args], { encoding: 'utf8' }).trim();
const out = await mkdtemp(path.join(tmpdir(), 'mayhem-studio-'));
try {
  execFileSync('npx', ['vite', 'build', '--config', 'vite.studio.config.ts', '--outDir', out], { cwd: app, stdio: 'inherit' });
  const html = await readFile(path.join(out, 'index.html'), 'utf8');
  if (!html.includes('<!-- mayhem-studio:host -->')) throw new Error('Studio index.html has no <!-- mayhem-studio:host --> marker; update this script.');
  await writeFile(path.join(out, 'index.html'), html.replace('<!-- mayhem-studio:host -->', HOST_META));
  await writeFile(path.join(out, 'VERSION.json'), JSON.stringify({ source: 'https://github.com/ryanabraham1/Mayhem', commit: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), uncommittedChanges: git('status', '--porcelain', '--', '.') !== '' }, null, 2) + '\n');
  await rm(target, { recursive: true, force: true });
  await cp(out, target, { recursive: true });
  await copyFile(path.resolve(mayhem, 'scripts/fetch-field-models.mjs'), path.resolve('scripts/fetch-field-models.mjs'));
  console.log(`Vendored Mayhem Studio into ${path.relative(process.cwd(), target)}`);
} finally {
  await rm(out, { recursive: true, force: true });
}
