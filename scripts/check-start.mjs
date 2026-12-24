// Checks that `npm start` works from nothing, as for who downloads the project for the first time.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const port = process.env.PORT || '3000';
const started = Date.now();
const program = spawn('npm', ['start'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: { ...process.env, PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
  detached: true,
});

let output = '';
const ready = new Promise((resolve, reject) => {
  program.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    output += chunk;
    if (output.includes('JARVIS è pronto')) resolve();
  });
  program.once('exit', (code) => reject(new Error(`npm start è terminato con il codice ${code}`)));
  setTimeout(() => reject(new Error('npm start non è pronto dopo 10 minuti')), 600_000).unref();
});

let status = 0;
try {
  await ready;
  const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: 'text/html' } });
  const app = await page.text();
  const health = await (await fetch(`http://127.0.0.1:${port}/health/ready`)).json();
  if (!app.includes('<title>JARVIS') || health.status !== 'ok') {
    throw new Error(`Risposta inattesa: ${JSON.stringify(health)}\n${app.slice(0, 300)}`);
  }
  process.stdout.write(`Funziona dopo ${Math.round((Date.now() - started) / 1000)} s\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  status = 1;
}
// Like Ctrl+C in a terminal, which reaches every program that npm has started.
program.stdout.on('close', () => process.exit(status));
setTimeout(() => {
  process.stderr.write('Il server non si è fermato\n');
  process.exit(1);
}, 20_000).unref();
process.kill(-program.pid, 'SIGINT');
