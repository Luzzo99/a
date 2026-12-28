import { mkdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { API, type ComputerFolder } from '@jarvis/types';
import { knock } from './control';
import { checkPath, exists, Folders, isInside, tooWide } from './folders';
import { HookCallSchema, judge, refusal } from './hook';
import { clientOf, LinkFile, serverAddress } from './link';
import { Log } from './log';
import { placesOf } from './places';
import { OPERATIONS, PolicyFile, type Operation } from './policy';
import { explain, invalid } from './problems';
import { Programs, useGitSettings, useWhatCameWithJarvis } from './programs';
import { SecretFiles } from './secret-files';
import { profileOf, Service, VERSION, type ServiceStatus } from './service';
import { trustProjects } from './trust';
import { keepOut, letIn } from './windows';

const HELP = `JARVIS Computer ${VERSION}: lavora su questo computer per JARVIS, solo dove è autorizzato.

  link --server https://… --code ABCD-EFGH [--name "Il mio PC"]
                              collega questo computer al tuo JARVIS. Il codice si legge nell'app,
                              in Altro > Computer
  unlink                      scollega questo computer
  run                         resta in ascolto (di solito lo avvia Windows)
  status [--json]             dice com'è la situazione
  stop                        ferma subito tutti i lavori in corso

  folders                     elenca le cartelle autorizzate
  folders add <cartella> [--read] [--create]
                              ne autorizza una: in lettura e scrittura, o in sola lettura
  folders remove <cartella>   le toglie l'autorizzazione, senza toccare i file
  allow <operazione>          accende un'operazione: write, commands, claude, push
  deny <operazione>           la spegne

Usati da chi installa JARVIS:
  configure [--account <nome>] [--claude <programma>] [--claude-folder <cartella>]
            [--path <cartella>]…
                              dice con quale account lavora e dove sono i suoi programmi
  retire                      scollega il computer e restituisce le cartelle
`;

const print = (text: string) => void process.stdout.write(`${text}\n`);
const places = placesOf();
const rules = new PolicyFile(places.policy);
const links = new LinkFile(places.state);

async function link(options: { server?: string; code?: string; name?: string }): Promise<void> {
  if (!options.server || !options.code) {
    throw invalid('Servono --server e --code: il codice si legge nell’app, in Altro > Computer');
  }
  const server = serverAddress(options.server);
  const before = links.read();
  const { token, computerId, owner } = await clientOf({ server, token: null }).call(
    API.linkComputer,
    {
      body: {
        code: options.code,
        name: (options.name ?? os.hostname()).slice(0, 60),
        profile: await profileOf(rules, new Programs(() => rules.read())),
      },
    },
  );
  links.save({ server, token, computerId, owner });
  print(`Collegato al JARVIS di ${owner}.`);
  // The old access is of no use any more. If the server is gone, so is the access.
  if (before)
    await clientOf(before)
      .call(API.unlinkComputer)
      .catch(() => undefined);
}

async function unlink(): Promise<void> {
  const known = links.read();
  if (!known) throw invalid('Questo computer non è collegato');
  try {
    await clientOf(known).call(API.unlinkComputer);
    print('Scollegato.');
  } catch (error) {
    print(
      `Scollegato da qui. Il server non ha risposto (${explain(error)}): toglilo anche dall'app.`,
    );
  }
  links.forget();
}

async function status({ json }: { json?: boolean }): Promise<void> {
  const policy = rules.read();
  const known = links.read();
  const running = (await knock(places, 'status')) as ServiceStatus | null;
  const { programs, account, isolated } =
    running?.profile ?? (await profileOf(rules, new Programs(() => policy)));
  if (json) {
    return print(
      JSON.stringify({
        version: VERSION,
        server: known?.server ?? null,
        owner: known?.owner ?? null,
        running: running !== null,
        connected: running?.connected ?? false,
        tasks: running?.tasks ?? 0,
        account,
        isolated,
        folders: policy.folders,
        operations: policy.operations,
        programs,
      }),
    );
  }
  print(`JARVIS Computer ${VERSION}`);
  print(`Collegato a: ${known ? `${known.server} (${known.owner})` : 'nessun server'}`);
  print(
    running
      ? `In funzione: ${running.connected ? 'in contatto con il server' : 'cerca il server'}, lavori in corso ${running.tasks}`
      : 'Non è in funzione',
  );
  print(`Account di JARVIS: ${policy.account ?? `nessuno, usa il tuo (${account})`}`);
  if (running && policy.account && !isolated) print(`Attenzione: ora usa l'account ${account}`);
  printFolders();
  print(
    `Operazioni accese: ${OPERATIONS.filter((name) => policy.operations[name]).join(', ') || 'nessuna'}`,
  );
  print(
    `Programmi: ${programs.shell}, Git ${programs.git ?? 'assente'}, Claude Code ${programs.claude ?? 'assente'}`,
  );
}

function printFolders(): void {
  const { folders } = rules.read();
  if (folders.length === 0) print('Cartelle autorizzate: nessuna');
  for (const { path: folder, access } of folders) {
    print(`Cartella: ${folder} (${access === 'write' ? 'lettura e scrittura' : 'sola lettura'})`);
  }
}

async function addFolder(input: string, options: { read?: boolean; create?: boolean }) {
  const full = path.resolve(input);
  checkPath(full);
  if (options.create) await mkdir(full, { recursive: true });
  if (!(await exists(full))) throw invalid(`Non esiste: ${full}. Aggiungi --create per crearla`);
  const folder = await realpath(full);
  if (!(await stat(folder)).isDirectory()) throw invalid(`Non è una cartella: ${folder}`);
  if (tooWide(folder, places)) {
    throw invalid(
      `${folder} contiene il sistema o troppe cose tue: scegli una cartella più interna`,
    );
  }
  if (rules.read().account && folder.startsWith('\\\\')) {
    throw invalid(`${folder} è in rete: JARVIS lavora solo sui dischi di questo computer`);
  }
  const added: ComputerFolder = { path: folder, access: options.read ? 'read' : 'write' };
  const { account, folders } = rules.change((policy) => ({
    ...policy,
    folders: [...policy.folders.filter((other) => other.path !== folder), added],
  }));
  await letIn(account, added, folders);
  if (account) await trustProjects(folder, !options.read);
  printFolders();
  const { OneDrive, OneDriveConsumer, OneDriveCommercial } = process.env;
  if ([OneDrive, OneDriveConsumer, OneDriveCommercial].some((c) => c && isInside(c, folder))) {
    print(
      'Attenzione: è una cartella di OneDrive. JARVIS non legge i file che stanno solo online, e ogni sua modifica viene caricata. Per i progetti è meglio una cartella fuori.',
    );
  }
}

async function removeFolder(input: string): Promise<void> {
  const full = path.resolve(input);
  const same = (folder: { path: string }) =>
    isInside(folder.path, full) && isInside(full, folder.path);
  if (!rules.read().folders.some(same)) throw invalid(`Non è tra le cartelle autorizzate: ${full}`);
  const { account, folders } = rules.change((policy) => ({
    ...policy,
    folders: policy.folders.filter((folder) => !same(folder)),
  }));
  await keepOut(account, full, folders);
  if (account) await trustProjects(full, false);
  printFolders();
}

/** Done for every folder, also when one of them cannot be reached. */
async function forFolders(
  folders: readonly ComputerFolder[],
  act: (folder: ComputerFolder) => Promise<void>,
): Promise<void> {
  for (const folder of folders) {
    try {
      if (!(await exists(folder.path))) throw invalid('adesso non c’è');
      await act(folder);
    } catch (error) {
      print(`${folder.path}: ${explain(error)}`);
      process.exitCode = 1;
    }
  }
}

/** A script is run by the same Node.js that is running this. */
const commandOf = (program: string) =>
  /\.[cm]?js$/.test(program) ? [process.execPath, program] : [program];

/** Repeated at each update: what the person has chosen stays as it is. */
async function configure(options: {
  account?: string;
  claude?: string;
  'claude-folder'?: string;
  path?: string[];
}): Promise<void> {
  const { account, folders } = rules.change((policy) => ({
    ...policy,
    account: options.account ?? policy.account,
    claude: options.claude ? commandOf(options.claude) : policy.claude,
    claudeFolder: options['claude-folder'] ?? policy.claudeFolder,
    path: options.path ?? policy.path,
  }));
  // For Windows an account made again is another one, also when its name is the same.
  await forFolders(folders, (folder) => letIn(account, folder, folders));
  print('Fatto.');
}

async function retire(): Promise<void> {
  if (links.read()) await unlink();
  const { account, folders } = rules.read();
  await forFolders(folders, ({ path: folder }) => keepOut(account, folder, []));
  if (account) for (const { path: folder } of folders) await trustProjects(folder, false);
  print('Fatto.');
}

function setOperation(name: string | undefined, on: boolean): void {
  const operation = OPERATIONS.find((known) => known === name);
  if (!operation) throw invalid(`Le operazioni sono: ${OPERATIONS.join(', ')}`);
  rules.change((policy) => ({
    ...policy,
    operations: { ...policy.operations, [operation satisfies Operation]: on },
  }));
  print(`${operation}: ${on ? 'acceso' : 'spento'}`);
}

/** Called by Claude Code before each action. Without a clear answer the action does not happen. */
async function hook(): Promise<void> {
  let text = '';
  for await (const part of process.stdin) text += String(part);
  const call = HookCallSchema.parse(JSON.parse(text));
  const policy = () => rules.read();
  const reason = await judge(
    call,
    new Folders(policy),
    new SecretFiles(() => policy().secretFiles),
    process.env.JARVIS_COMPUTER_TASK ?? call.cwd,
  );
  if (reason) print(refusal(reason));
}

async function run(): Promise<void> {
  const stopping = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
    process.once(signal, () => stopping.abort());
  }
  useGitSettings(places);
  const service = new Service({
    places,
    hook: { program: process.execPath, args: [fileURLToPath(import.meta.url), 'hook'] },
    log: new Log(path.join(places.state, 'log.txt'), (line) => void process.stdout.write(line)),
  });
  await service.run(stopping.signal);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      server: { type: 'string' },
      code: { type: 'string' },
      name: { type: 'string' },
      read: { type: 'boolean' },
      create: { type: 'boolean' },
      json: { type: 'boolean' },
      account: { type: 'string' },
      claude: { type: 'string' },
      'claude-folder': { type: 'string' },
      path: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help) return print(HELP);
  // Claude Code gives the hook the same environment that it has.
  if (command !== 'hook') useWhatCameWithJarvis(rules.read());
  switch (command) {
    case 'link':
      return link(values);
    case 'unlink':
      return unlink();
    case 'run':
      return run();
    case 'status':
      return status(values);
    case 'stop': {
      const answer = (await knock(places, 'stop')) as { stopped: number } | null;
      return print(answer ? `Fermati: ${answer.stopped}` : 'JARVIS Computer non è in funzione');
    }
    case 'folders':
      if (rest[0] === 'add' && rest[1]) return addFolder(rest[1], values);
      if (rest[0] === 'remove' && rest[1]) return removeFolder(rest[1]);
      return printFolders();
    case 'allow':
    case 'deny':
      return setOperation(rest[0], command === 'allow');
    case 'configure':
      return configure(values);
    case 'retire':
      return retire();
    case 'hook':
      return hook();
    case 'version':
      return print(VERSION);
    default:
      return print(HELP);
  }
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (error: unknown) => {
    process.stderr.write(`${explain(error)}\n`);
    // For Claude Code 2 means: do not do it.
    process.exit(process.argv[2] === 'hook' ? 2 : 1);
  },
);
