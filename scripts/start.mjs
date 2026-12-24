// Starts JARVIS on this computer, building what is missing: npm start
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';
const port = process.env.PORT || '3000';
const say = (text) => process.stdout.write(`${text}\n`);
const fail = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(1);
};

const { CODESPACE_NAME, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN } = process.env;
const codespace =
  CODESPACE_NAME && GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
    ? `https://${CODESPACE_NAME}-${port}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`
    : null;

function sayReady() {
  const address = Object.values(networkInterfaces())
    .flat()
    .find((item) => item?.family === 'IPv4' && !item.internal)?.address;
  say('\nJARVIS è pronto. Aprilo nel browser:\n');
  if (codespace) {
    say(`  ${codespace}\n`);
    return;
  }
  say(`  da questo computer                http://localhost:${port}`);
  if (address) say(`  dal telefono, sulla stessa Wi-Fi  http://${address}:${port}`);
  say('\nPer fermarlo premi Ctrl+C.\n');
}

/** What answers on the port: nothing, JARVIS or another program. */
async function occupant() {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/health/live`, {
      signal: AbortSignal.timeout(3_000),
    });
    return (await answer.json()).status === 'ok' ? 'jarvis' : 'other';
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? null : 'other';
  }
}

const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const installed = spawnSync('pnpm', ['--version'], { cwd: root, encoding: 'utf8', shell: windows });
const pnpm =
  `pnpm@${installed.stdout?.trim()}` === packageManager
    ? ['pnpm']
    : ['npx', '--yes', packageManager];

function run(what, ...args) {
  say(what);
  const [command, ...first] = pnpm;
  const { status, stdout, stderr, error } = spawnSync(command, [...first, ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: windows,
    env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
  });
  if (status === 0) return;
  fail(`${stdout ?? ''}\n${stderr ?? ''}\n${error ?? ''}\nNon riuscito: il motivo è qui sopra.`);
}

/** When something in these places changed for the last time. */
function lastChange(paths) {
  let last = 0;
  for (const path of paths) {
    const stats = statSync(path);
    last = Math.max(
      last,
      stats.isDirectory()
        ? lastChange(readdirSync(path).map((name) => join(path, name)))
        : stats.mtimeMs,
    );
  }
  return last;
}

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  fail(`Serve Node.js 22.18 o successivo, qui c'è ${process.versions.node}: https://nodejs.org`);
}

const other = await occupant();
if (other === 'jarvis') {
  sayReady();
  process.exit(0);
}
if (other) fail(`La porta ${port} è usata da un altro programma. Scegline una con PORT=3001.`);

const lockfile = join(root, 'pnpm-lock.yaml');
const libraries = join(root, 'node_modules/.modules.yaml');
if (!existsSync(libraries) || lastChange([lockfile]) > lastChange([libraries])) {
  run('Scarico le librerie, la prima volta serve qualche minuto…', 'install', '--frozen-lockfile');
}
const web = join(root, 'apps/mobile/dist');
const page = join(web, 'index.html');
const sources = [
  ...['app', 'src', 'public', 'assets', 'package.json', 'app.config.ts'].map((name) =>
    join(root, 'apps/mobile', name),
  ),
  ...['types', 'shared', 'permissions'].map((name) => join(root, 'packages', name, 'src')),
];
if (!existsSync(page) || lastChange(sources) > lastChange([page])) {
  run('Preparo l’app, serve circa un minuto…', '--filter', '@jarvis/mobile', 'build:web');
}
run('Preparo il server…', '--filter', '@jarvis/backend', 'build');

const server = spawn(
  process.execPath,
  [
    ...(existsSync(join(root, 'apps/backend/.env')) ? ['--env-file=.env'] : []),
    '--enable-source-maps',
    'dist/main.js',
  ],
  {
    cwd: join(root, 'apps/backend'),
    stdio: 'inherit',
    env: {
      LOG_LEVEL: 'warn',
      ...(codespace && { PUBLIC_URL: codespace }),
      ...process.env,
      PORT: port,
      WEB_DIR: web,
    },
  },
);
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));

while ((await occupant()) !== 'jarvis') await new Promise((resolve) => setTimeout(resolve, 300));
sayReady();
