// Puts the whole program in one file: on the PC there is only Node.js, and nothing to install.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const path = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const { version } = JSON.parse(readFileSync(path('package.json'), 'utf8'));

export const buildProgram = (outfile) =>
  build({
    entryPoints: [path('src/main.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    define: { JARVIS_VERSION: JSON.stringify(version) },
    legalComments: 'none',
    logLevel: 'warning',
  });

// The build of the server makes it too, to give it to the computers that it will be linked to.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildProgram(path('dist/jarvis-computer.mjs'));
}
