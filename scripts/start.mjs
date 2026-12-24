// Starts JARVIS on this computer, building what is missing: pnpm start
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const say = (text) => process.stdout.write(`${text}\n`);
const fail = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(1);
};

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  fail(`Serve Node.js 22.18 o successivo, qui c'è ${process.versions.node}: https://nodejs.org`);
}

function run(what, ...args) {
  say(what);
  const { status, stdout, stderr } = spawnSync('pnpm', args, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
  });
  if (status !== 0) fail(`${stdout ?? ''}\n${stderr ?? ''}\nNon riuscito: il motivo è qui sopra.`);
}

/** When something in these places changed for the last time. */
function lastChange(paths) {
  let last = 0;
  for (const path of paths) {
    const stats = statSync(path);
    if (stats.isDirectory())
      last = Math.max(last, lastChange(readdirSync(path).map((name) => join(path, name))));
    else last = Math.max(last, stats.mtimeMs);
  }
  return last;
}

if (!existsSync(join(root, 'node_modules/fastify'))) {
  run('Scarico le librerie (solo la prima volta)...', 'install', '--frozen-lockfile');
}

const web = join(root, 'apps/mobile/dist');
const sources = ['app', 'src', 'public', 'assets', 'package.json', 'app.config.ts']
  .map((name) => join(root, 'apps/mobile', name))
  .concat(join(root, 'packages/types/src'), join(root, 'packages/shared/src'));
if (
  !existsSync(join(web, 'index.html')) ||
  lastChange(sources) > statSync(join(web, 'index.html')).mtimeMs
) {
  run("Preparo l'app (circa un minuto)...", '--filter', '@jarvis/mobile', 'build:web');
}
run('Preparo il server...', '--filter', '@jarvis/backend', 'build');

const port = process.env.PORT || '3000';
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
    env: { LOG_LEVEL: 'warn', ...process.env, PORT: port, WEB_DIR: web },
  },
);
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));

for (let attempt = 0; attempt < 120; attempt += 1) {
  const ready = await fetch(`http://127.0.0.1:${port}/health/ready`).catch(() => null);
  if (ready?.ok) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((item) => item?.family === 'IPv4' && !item.internal)
  .map((item) => `http://${item.address}:${port}`);
say(`
JARVIS è pronto.

  Su questo computer:          http://localhost:${port}
  Dal telefono, stesso Wi-Fi: ${addresses[0] ?? 'nessuna rete trovata'}

La chiave OpenAI va in apps/backend/.env (OPENAI_API_KEY=...). Per fermare JARVIS premi Ctrl+C.
`);
