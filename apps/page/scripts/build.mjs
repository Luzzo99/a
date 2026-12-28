// Puts the app, its server and the database in one folder, dist/, that a page opens by itself. It
// starts from the web version of the app: run `pnpm --filter @jarvis/mobile build:web` before.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { readMigrations } from '../../backend/src/database/migrator.ts';
import { RUNTIME } from '../src/server/voice-list.ts';
import { voiceFiles } from './voice-files.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, '../mobile/dist');
const dist = join(root, 'dist');
const require = createRequire(import.meta.url);

/** Where the page will be shown: it cannot know it, and the shortcuts of a phone have to. */
const address = process.env.JARVIS_PAGE_ADDRESS ?? '';
if (address && !/^https:\/\/[\w.-]+(?:\/[\w.-]+)*$/.test(address)) {
  throw new Error('JARVIS_PAGE_ADDRESS è l’indirizzo https della pagina, senza altro in fondo');
}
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
      '@jarvis/ai-engine/claude-code',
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

/** What PostgreSQL reads once its database exists: the rest is for making one, or for others. */
const NEEDED = [
  /^\/home\//,
  /^\/pglite\/bin\//,
  /^\/pglite\/lib\/postgresql\/(?:dict_snowball|plpgsql)\.so$/,
  /^\/pglite\/share\/postgresql\/timezone(?:\/|sets\/Default$)/,
  /^\/pglite\/share\/postgresql\/tsearch_data\/\w+\.stop$/,
];
/** Its files, each with its place in the only one that the library downloads. */
let postgresFiles = [];

/** The library knows by heart where every file begins: it has to forget those left out. */
function chooseFiles(code) {
  const list = /\{files:\[(\{filename:.*?\})\],remote_package_size:[\de.]+\}/.exec(code);
  if (!list) return code;
  const all = [...list[1].matchAll(/filename:"([^"]+)",start:([\de.]+),end:([\de.]+)/g)];
  let size = 0;
  postgresFiles = all
    .map(([, name, start, end]) => ({ name, start: Number(start), end: Number(end) }))
    .filter(({ name }) => NEEDED.some((pattern) => pattern.test(name)));
  const files = postgresFiles.map(({ name: filename, start, end }) => {
    const position = size;
    size += end - start;
    return { filename, start: position, end: size };
  });
  return code.replace(list[0], () => JSON.stringify({ files, remote_package_size: size }));
}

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
    onLoad({ filter: /[\\/]pglite[\\/]dist[\\/]chunk-\w+\.js$/ }, async ({ path }) => ({
      contents: chooseFiles(await readFile(path, 'utf8')),
    }));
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
  entryPoints: {
    server: 'src/server/main.ts',
    isolated: 'src/server/isolated-entry.ts',
    voice: 'src/server/voice-entry.ts',
  },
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
await cp(join(quickjs, 'emscripten-module.wasm'), server('emscripten-module.wasm'));
await writeJson('migrations.json', readMigrations());

/** One file holds all those of PostgreSQL. Here each one has its name, and can be read. */
if (postgresFiles.length === 0) throw new Error('The files of PostgreSQL are not where they were');
const bundle = await readFile(join(pglite, 'pglite.data'));
await writeJson(
  'postgres-files.json',
  postgresFiles.map(({ name, start, end }) => {
    const content = bundle.subarray(start, end);
    const text = content.toString('utf8');
    return Buffer.from(text).equals(content) && !text.includes('\0')
      ? { name, text }
      : { name, base64: content.toString('base64') };
  }),
);

const vector = join(dirname(require.resolve('@electric-sql/pglite-pgvector')), 'vector.tar.gz');
const inVector = (name) =>
  execFileSync('tar', ['xzOf', vector, name], { maxBuffer: 10_000_000, encoding: 'buffer' });
await writeFile(server('vector.wasm'), inVector('lib/postgresql/vector.so'));
await writeJson('vector.json', {
  control: inVector('share/postgresql/extension/vector.control').toString('utf8'),
  sql: inVector('share/postgresql/extension/vector--1.0.0.sql').toString('utf8'),
});

/** A database is full of empty space: a number stands for that many zeros, between two texts. */
const ZEROS = 32;

function withoutZeros(data) {
  const parts = [];
  let from = 0;
  for (let index = 0; index < data.length;) {
    let end = index;
    while (data[end] === 0) end += 1;
    if (end - index >= ZEROS) {
      if (index > from) parts.push(data.subarray(from, index).toString('base64'));
      parts.push(end - index);
      from = end;
    }
    index = end + 1;
  }
  if (from < data.length) parts.push(data.subarray(from).toString('base64'));
  return parts;
}

// Its code uses that of the server, which has to be compiled before it can run.
const maker = server('make.mjs');
await build({
  ...options,
  entryPoints: ['scripts/ready-database.ts'],
  outfile: maker,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  plugins: [
    {
      name: 'keep-packages-external',
      setup({ onResolve }) {
        onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
          kind === 'entry-point' || path.startsWith('@jarvis/')
            ? undefined
            : { path, external: true },
        );
      },
    },
  ],
});
const { readyDatabase } = await import(pathToFileURL(maker).href);
await rm(maker);
const { folders, files: databaseFiles } = await readyDatabase(
  join(root, '../backend/src/database/migrations'),
);
await writeJson('database.json', {
  folders,
  files: databaseFiles.map(({ name, data }) => ({ name, parts: withoutZeros(data) })),
});

// The voice ---------------------------------------------------------------------------------------

/** Prepared once by voice.mjs. Without it the page does not offer it. */
const voice = join(root, 'voice');
const list = await readFile(join(voice, 'voice.json'), 'utf8').then(JSON.parse, () => null);
const inVoice = await Promise.all(
  (list?.files ?? []).map(async ({ name }) => [name, await readFile(join(voice, name))]),
);
const onnx = dirname(require.resolve('onnxruntime-web/wasm'));
if (list) inVoice.push([RUNTIME, await readFile(join(onnx, 'ort-wasm-simd-threaded.wasm'))]);
const { version } = JSON.parse(await readFile(join(onnx, '../package.json'), 'utf8'));
await mkdir(join(dist, 'voice'));
for (const [name, data] of voiceFiles(`${list?.id ?? 'none'}-${version}`, inVoice)) {
  await writeFile(join(dist, 'voice', name), data);
}

// The app -----------------------------------------------------------------------------------------

/**
 * What only a site of its own can use: installation, notifications, icons, compressed copies, and the
 * microphone for the ears of the server.
 */
const LEFT_OUT =
  /^(?:index\.html|sw\.js|microphone\.js|metadata\.json|manifest\.webmanifest|[^/]+\.(?:png|ico))$|\.(?:br|gz)$/;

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
const page = (await readFile(join(root, 'index.html'), 'utf8'))
  .replace('name="jarvis:address" content=""', `name="jarvis:address" content="${address}"`)
  .replace('<!-- app -->', preload.join('\n    '));
await writeFile(join(dist, 'index.html'), page);
await cp(join(root, 'src/page/opening.css'), join(dist, 'opening.css'));

const made = (await readdir(dist, { recursive: true, withFileTypes: true })).filter((entry) =>
  entry.isFile(),
);
process.stdout.write(`${made.length} file in ${relative(process.cwd(), dist) || dist}\n`);
