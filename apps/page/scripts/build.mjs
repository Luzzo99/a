// Puts the app, its server and the database in one folder, dist/, that a page opens by itself. It
// starts from the web version of the app: run `pnpm --filter @jarvis/mobile build:web` before.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readMigrations } from '../../backend/src/database/migrator.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, '../mobile/dist');
const dist = join(root, 'dist');
const require = createRequire(import.meta.url);

if (!existsSync(join(app, 'index.html'))) {
  throw new Error('Manca la versione web dell’app: pnpm --filter @jarvis/mobile build:web');
}
await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'server'), { recursive: true });

// The scripts -------------------------------------------------------------------------------------

const shim = (name) => join(root, 'src/shims', `${name}.ts`);
/** What takes the place of Node, and of the services that a page does not use. */
const SHIMS = {
  'node:crypto': shim('crypto'),
  'node:net': shim('net'),
  'node:os': shim('os'),
  'node:stream': shim('stream'),
  'node:url': shim('url'),
  'node:worker_threads': shim('worker-threads'),
  'node:zlib': shim('zlib'),
  ...Object.fromEntries(
    [
      'node:dns/promises',
      'node:fs',
      'node:http',
      'node:http2',
      'node:https',
      'node:module',
      '@electric-sql/pglite-pgvector',
      'ioredis',
      'nodemailer',
      'nodemailer/lib/mail-composer/index.js',
      'openai',
      'pg',
      'pino',
    ].map((name) => [name, shim('unavailable')]),
  ),
  '@prometheus-io/client': shim('metrics'),
  mammoth: shim('mammoth'),
};

const shims = {
  name: 'shims',
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^[^./]/ }, ({ path }) =>
      SHIMS[path] ? { path: SHIMS[path] } : undefined,
    );
    // The database looks for Node before it uses the browser, and does not need to find it.
    onResolve({ filter: /^(?:node:)?[\w/]+$/ }, ({ path, importer }) =>
      importer.includes('/pglite/') ? { path, namespace: 'nothing' } : undefined,
    );
    onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'module.exports = {};' }));
  },
};

const options = {
  absWorkingDir: root,
  bundle: true,
  platform: 'browser',
  target: ['safari16.4', 'chrome111', 'firefox115'],
  // For whoever is looking for a fault: `pnpm build --readable`.
  minify: !process.argv.includes('--readable'),
  legalComments: 'none',
  logLevel: 'warning',
};
await build({ ...options, entryPoints: { start: 'src/page/start.ts' }, outdir: 'dist' });
await build({
  ...options,
  entryPoints: { server: 'src/server/main.ts', isolated: 'src/server/isolated-entry.ts' },
  outdir: 'dist/server',
  format: 'esm',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  inject: [shim('buffer')],
  plugins: [shims],
});

// The database ------------------------------------------------------------------------------------

const pglite = dirname(require.resolve('@electric-sql/pglite'));
const quickjs = dirname(
  createRequire(require.resolve('quickjs-emscripten')).resolve(
    '@jitl/quickjs-wasmfile-release-sync',
  ),
);
const server = (name) => join(dist, 'server', name);
const writeJson = (name, value) => writeFile(server(name), JSON.stringify(value));

await cp(join(pglite, 'pglite.wasm'), server('postgres.wasm'));
await cp(join(pglite, 'initdb.wasm'), server('initdb.wasm'));
await cp(join(quickjs, 'emscripten-module.wasm'), server('emscripten-module.wasm'));
await writeJson('migrations.json', readMigrations());

/** One file holds all those of PostgreSQL. Here each one has its name, and can be read. */
function postgresFiles() {
  const data = readFileSync(join(pglite, 'pglite.data'));
  const scripts = readFilesOf(pglite, '.js');
  const list = scripts.map((code) => /files:(\[\{filename:.*?\}\]),/.exec(code)?.[1]).find(Boolean);
  const files = [...(list ?? '').matchAll(/filename:"([^"]+)",start:([\de.]+),end:([\de.]+)/g)];
  let position = 0;
  const parts = files.map(([, name, start, end]) => {
    if (Number(start) !== position) throw new Error(`${name} is not where it should be`);
    const content = data.subarray(position, (position = Number(end)));
    const text = content.toString('utf8');
    return Buffer.from(text).equals(content) && !text.includes('\0')
      ? { name, text }
      : { name, base64: content.toString('base64') };
  });
  if (position !== data.length) throw new Error('Some files of PostgreSQL are missing');
  return parts;
}

function readFilesOf(folder, extension) {
  return readFileNames(folder)
    .filter((name) => name.endsWith(extension))
    .map((name) => readFileSync(join(folder, name), 'utf8'));
}

function readFileNames(folder) {
  return execFileSync('ls', [folder], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

await writeJson('postgres-files.json', postgresFiles());

const vector = join(dirname(require.resolve('@electric-sql/pglite-pgvector')), 'vector.tar.gz');
const inVector = (name) =>
  execFileSync('tar', ['xzOf', vector, name], { maxBuffer: 10_000_000, encoding: 'buffer' });
await writeFile(server('vector.wasm'), inVector('lib/postgresql/vector.so'));
await writeJson('vector.json', {
  control: inVector('share/postgresql/extension/vector.control').toString('utf8'),
  sql: inVector('share/postgresql/extension/vector--1.0.0.sql').toString('utf8'),
});

// The app -----------------------------------------------------------------------------------------

/** What only a site of its own can use: installation, notifications and icons. */
const LEFT_OUT = /^(?:index\.html|sw\.js|metadata\.json|manifest\.webmanifest|[^/]+\.(?:png|ico))$/;

const files = (await readdir(app, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => relative(app, join(entry.parentPath, entry.name)))
  .filter((name) => !LEFT_OUT.test(name));
/** Every file in one folder for its kind, with a name that any address can hold. */
const newNames = new Map(
  files.map((name) => {
    const plain = basename(name)
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+/, '');
    const kind = extname(name) === '.js' ? 'app' : 'assets';
    return [name, name.includes('/') ? `${kind}/${plain}` : plain];
  }),
);
if (new Set(newNames.values()).size !== files.length) throw new Error('Two files have one name');

for (const [name, newName] of newNames) {
  await mkdir(dirname(join(dist, newName)), { recursive: true });
  if (extname(name) !== '.js') {
    await cp(join(app, name), join(dist, newName));
    continue;
  }
  // Inside the page of others the address of a file is known only when the page is opened.
  let code = await readFile(join(app, name), 'utf8');
  for (const [other, otherNew] of newNames) {
    code = code.replaceAll(`"/${other}"`, `(document.baseURI+"${otherNew}")`);
  }
  const forgotten = /"\/(?:_expo|assets)\/[^"]*"/.exec(code);
  if (forgotten) throw new Error(`${name} still asks for ${forgotten[0]}`);
  await writeFile(join(dist, newName), code);
}

const scripts = [
  ...(await readFile(join(app, 'index.html'), 'utf8')).matchAll(/<script src="\/([^"]+)"/g),
];
const preload = scripts.map(
  ([, name]) => `<link rel="preload" as="script" href="${newNames.get(name)}" />`,
);
const page = await readFile(join(root, 'index.html'), 'utf8');
await writeFile(join(dist, 'index.html'), page.replace('<!-- app -->', preload.join('\n    ')));
await cp(join(root, 'src/page/opening.css'), join(dist, 'opening.css'));

const made = (await readdir(dist, { recursive: true, withFileTypes: true })).filter((entry) =>
  entry.isFile(),
);
process.stdout.write(`${made.length} file in ${relative(process.cwd(), dist) || dist}\n`);
