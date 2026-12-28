// Compiles the server into dist/. The packages of this repository are included in the bundle, the
// others stay in node_modules: some of them load files next to their own code.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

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
          kind === 'entry-point' || name.startsWith('@jarvis/')
            ? undefined
            : { path: name, external: true },
        );
      },
    },
  ],
});
await cp(path('src/database/migrations'), path('dist/migrations'), { recursive: true });
