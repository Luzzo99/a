// Puts the server in one folder with all that it needs, for a computer that has only Node.js:
//   node scripts/pack.mjs [--from-scratch] <folder>
// With --from-scratch it first gets the packages: for a copy of the repository made only for this.
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { root, runPnpm } from './pnpm.mjs';

const say = (text) => process.stdout.write(`${text}\n`);
const fail = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(1);
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'from-scratch': { type: 'boolean' } },
});
if (!positionals[0]) fail('Scrivi in quale cartella preparare il server');
const target = resolve(positionals[0]);
if ((await readdir(target).catch(() => [])).length > 0) fail(`${target} non è vuota`);

function run(what, args, options) {
  say(what);
  const problem = runPnpm(args, options);
  if (problem) fail(`${problem}\n\nNon riuscito: il motivo è qui sopra.`);
}

const lockfile = join(root, 'pnpm-lock.yaml');
const locked = await readFile(lockfile, 'utf8');
/** Parts of the drawing library made for the apps of the phones. They weigh as much as all the rest. */
const ONLY_FOR_PHONES = /^ {6}react-native-skia-(?:android|apple-\w+): .*\n/gm;

if (values['from-scratch']) {
  const installed = await stat(join(root, 'node_modules')).catch(() => null);
  if (installed) fail('Qui le librerie ci sono già: togli --from-scratch');
  await writeFile(lockfile, locked.replace(ONLY_FOR_PHONES, ''));
  run('Scarico ciò che serve per preparare JARVIS…', ['install', '--frozen-lockfile']);
}
run('Preparo l’app…', ['--filter', '@jarvis/mobile', 'build:web']);
run('Preparo il server…', ['--filter', '@jarvis/backend', 'build']);

// The packages of the server go in the new folder, as if the other projects did not exist: those in
// this one are for who develops JARVIS.
const projects = ['.', 'apps/backend'];
for (const name of await readdir(join(root, 'packages'))) projects.push(`packages/${name}`);
await mkdir(target, { recursive: true });
for (const project of projects) {
  await cp(join(root, project, 'package.json'), join(target, project, 'package.json'));
}
await cp(join(root, 'pnpm-workspace.yaml'), join(target, 'pnpm-workspace.yaml'));
await writeFile(join(target, 'pnpm-lock.yaml'), only(projects));
run(
  'Preparo le librerie del server…',
  [
    'install',
    '--prod',
    '--prefer-offline',
    '--frozen-lockfile',
    // Not tied to the copies that pnpm keeps for every project of this computer.
    '--config.package-import-method=copy',
  ],
  { cwd: target },
);

/** The lockfile with only some of its projects. */
function only(names) {
  const [, before, importers, after] = /^(.*^importers:\n)(.*?)(^\S.*)$/ms.exec(locked) ?? [];
  if (!importers) throw new Error('pnpm-lock.yaml is not written as expected');
  const kept = importers
    .split(/^(?= {2}\S)/m)
    .filter((part) => names.includes(/^ {2}([^:]+):/.exec(part)?.[1]));
  return before + kept.join('') + after;
}

// The packages of this repository are already inside the server.
for (const name of [
  'apps/backend/node_modules/@jarvis',
  'node_modules/.bin',
  'packages',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
]) {
  await rm(join(target, name), { recursive: true, force: true });
}
// Read only by who writes programs: without them the files to copy are half as many.
const libraries = join(target, 'node_modules');
for (const name of await readdir(libraries, { recursive: true })) {
  if (/\.(?:map|d\.[cm]?ts)$/.test(name)) await rm(join(libraries, name), { recursive: true });
}
await cp(join(root, 'apps/backend/dist'), join(target, 'apps/backend/dist'), { recursive: true });
await cp(join(root, 'apps/mobile/dist'), join(target, 'web'), { recursive: true });
say(`Il server è in ${target}`);
