// Builds the page and the server for the desktop app.
//   node scripts/build-app.mjs            with the private additions if they are present
//   node scripts/build-app.mjs --public   without them: what a public copy of the project builds
//   node scripts/build-app.mjs --official with them, and an error if they are missing
import { build as buildPage } from 'vite';
import { build as buildServer } from 'esbuild';
import { rmSync } from 'node:fs';

if (process.argv.includes('--public')) process.env.FAMILIAR_EXTRAS = '0';
const { extrasEntry, withExtras } = await import('./extras.mjs');
if (process.argv.includes('--official') && !withExtras()) {
  console.error('An official build needs the private folder, which is not here.');
  process.exit(1);
}
// The folder is emptied first, so nothing from an earlier build of the other kind is left in it.
const out = 'dist';
// Likewise the private side: a public build must not carry one over.
rmSync('dist-private', { recursive: true, force: true });
await buildPage({ build: { outDir: out, emptyOutDir: true } });
await buildServer({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  alias: { '@extras': extrasEntry() },
  outfile: 'dist-server/index.mjs',
  logLevel: 'warning',
});
if (withExtras()) await (await import('../private/tools/build.mjs')).buildPrivate();
console.log(`[build] ${withExtras() ? 'with private additions' : 'public only'} -> ${out}`);
