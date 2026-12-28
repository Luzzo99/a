// Puts the whole program in one file: on the PC there is only Node.js, and nothing to install.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const path = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const { version } = JSON.parse(readFileSync(path('package.json'), 'utf8'));

await build({
  entryPoints: [path('src/main.ts')],
  outfile: path('dist/jarvis-computer.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  define: { JARVIS_VERSION: JSON.stringify(version) },
  legalComments: 'none',
  logLevel: 'warning',
});
