// Compiles the server into dist/. The packages of this repository are included in the bundle, the
// others stay in node_modules: some of them load files next to their own code. Of ONNX Runtime, which
// weighs more than all the rest, only what the voice and the ears need is taken.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildProgram } from '../../computer/scripts/build.mjs';

const root = new URL('..', import.meta.url);
const path = (relative) => fileURLToPath(new URL(relative, root));

await rm(path('dist'), { recursive: true, force: true });
await build({
  absWorkingDir: path('.'),
  entryPoints: {
    main: 'src/main.ts',
    migrate: 'src/migrate.ts',
    'isolated-worker': 'src/core/isolated-worker.ts',
    'check-worker': 'src/database/check-worker.ts',
    'model-worker': 'src/voice/model-worker.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [
    {
      name: 'keep-packages-external',
      setup({ onResolve }) {
        onResolve({ filter: /^[^./]/ }, ({ path: name, kind }) =>
          kind === 'entry-point' || name.startsWith('@jarvis/') || name.startsWith('onnxruntime-')
            ? undefined
            : { path: name, external: true },
        );
      },
    },
  ],
});
await cp(path('src/database/migrations'), path('dist/migrations'), { recursive: true });
const onnx = dirname(fileURLToPath(import.meta.resolve('onnxruntime-web')));
await mkdir(path('dist/onnxruntime'));
for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await cp(join(onnx, name), path(`dist/onnxruntime/${name}`));
}
// What the server gives to a PC: the program that works there, and who installs it.
await buildProgram(path('dist/computer/jarvis-computer.mjs'));
await cp(path('../../infrastructure/windows/install.ps1'), path('dist/computer/install.ps1'));
