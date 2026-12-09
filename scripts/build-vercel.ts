/**
 * Builds the live status function for Vercel (Build Output API, .vercel/output).
 * Only the function is deployed there; the app itself lives on GitHub Pages.
 *
 *   node scripts/build-vercel.ts
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, '.vercel/output');
const FUNC = join(OUT, 'functions/status.func');

await rm(OUT, { recursive: true, force: true });
await mkdir(FUNC, { recursive: true });
await build({
  root: ROOT,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: join(ROOT, 'src/server/status.ts'),
    outDir: FUNC,
    emptyOutDir: false,
    target: 'node22',
    rolldownOptions: { output: { format: 'es', entryFileNames: 'index.mjs' } },
  },
});
await writeFile(
  join(FUNC, '.vc-config.json'),
  JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 30 }),
);
await writeFile(join(FUNC, 'package.json'), JSON.stringify({ type: 'module' }));
await writeFile(
  join(OUT, 'config.json'),
  JSON.stringify({
    version: 3,
    routes: [
      { src: '^/status\\.json$', dest: '/status' },
      { src: '^/$', status: 307, headers: { Location: 'https://beg-lag.github.io/hoy-circulo/' } },
    ],
  }),
);
console.log('Vercel output ready: /status.json');
