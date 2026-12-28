import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { redactCredentials, redactSecrets, truncate } from '@jarvis/shared';
import type { GitAction } from '@jarvis/types';
import { exists, type Folders } from './folders';
import { invalid, refused } from './problems';
import { capture, childEnvironment } from './processes';
import type { Policy } from './policy';
import type { SecretFiles } from './secret-files';
import { findProgram } from './shell';

const TIMEOUT_MS = 100_000;
const SHOWN = 60_000;

/** Nothing written in the settings of a repository is run just by looking at it. */
const QUIET = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'color.ui=false',
  '-c',
  'advice.detachedHead=false',
];
const NO_PROGRAMS = ['--no-ext-diff', '--no-textconv'];

export interface GitRun {
  folder: string;
  args: readonly string[];
  input?: string;
  signal?: AbortSignal;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export function gitProgram(): string {
  const program = findProgram(process.platform === 'win32' ? ['git.exe'] : ['git']);
  if (!program) throw invalid('Su questo computer Git non è installato');
  return program;
}

/** What Git answers. When it fails, its own words are the best explanation. */
export async function git(run: GitRun): Promise<string> {
  const { code, output, errors } = await capture({
    program: gitProgram(),
    args: [...QUIET, ...run.args],
    cwd: run.folder,
    env: childEnvironment(run.env),
    ...(run.input === undefined ? {} : { input: run.input }),
    ...(run.signal ? { signal: run.signal } : {}),
    timeoutMs: run.timeoutMs ?? TIMEOUT_MS,
  });
  if (code === 0) return output;
  const words = redactSecrets((errors || output).trim());
  throw invalid(`Git non è riuscito: ${truncate(words, 1_500) || `codice ${code}`}`);
}

export class Repositories {
  constructor(
    private readonly folders: Folders,
    private readonly secrets: SecretFiles,
    private readonly policy: () => Policy,
  ) {}

  async run(input: string, action: GitAction, signal?: AbortSignal): Promise<{ text: string }> {
    const writes = ['commit', 'switch', 'pull'].includes(action.action);
    const { path: folder } = await this.folders.resolve(input, writes ? 'write' : 'read');
    if (!(await stat(folder)).isDirectory()) throw invalid(`${folder} non è una cartella`);
    const call = (args: string[], more: Partial<GitRun> = {}) =>
      git({ folder, args, ...(signal ? { signal } : {}), ...more });
    // A repository can begin above the folder it was asked about.
    const top = await call(['rev-parse', '--show-toplevel']).catch(() => {
      throw invalid(`${folder} non è sotto Git`);
    });
    await this.folders.contain(path.normalize(top.trim()));
    const text = await this.act(action, call);
    const cut = text.length > SHOWN ? `${text.slice(0, SHOWN)}\n… (il resto è omesso)` : text;
    return { text: redactCredentials(cut).trim() };
  }

  private async act(
    action: GitAction,
    call: (args: string[], more?: Partial<GitRun>) => Promise<string>,
  ): Promise<string> {
    switch (action.action) {
      case 'status':
        return call(['status', '--short', '--branch']);
      case 'diff': {
        const what = [...(action.staged ? ['--cached'] : []), ...NO_PROGRAMS];
        const only = action.file ? ['--', action.file] : [];
        const summary = await call(['diff', '--stat', ...what, ...only]);
        return summary && `${summary}\n${await call(['diff', ...what, ...only])}`;
      }
      case 'log':
        return call(['log', '-n', String(action.count), '--date=short', '--format=%h %ad %an: %s']);
      case 'show':
        return call(['show', '--stat', '--patch', ...NO_PROGRAMS, reference(action.commit)]);
      case 'branches':
        return call(['branch', '--all', '--verbose', '--sort=-committerdate']);
      case 'commit':
        return this.commit(action.message, call);
      case 'switch':
        await call(['switch', ...(action.create ? ['--create'] : []), reference(action.branch)]);
        return call(['status', '--short', '--branch']);
      case 'pull':
        // Never a merge that nobody has looked at.
        return call(['pull', '--ff-only']);
      case 'push':
        return this.push(call);
    }
  }

  /** Saves everything, unless something in it must not enter a repository. */
  private async commit(
    message: string,
    call: (args: string[], more?: Partial<GitRun>) => Promise<string>,
  ): Promise<string> {
    await call(['add', '--all']);
    const staged = await call(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
    const names = staged.split('\0').filter(Boolean);
    if (names.length === 0 && !(await call(['diff', '--cached', '--name-only']))) {
      throw invalid('Non c’è nulla di nuovo da salvare');
    }
    const keys = names.filter((name) => this.secrets.includes(name));
    const added = (await call(['diff', '--cached', '--unified=0', ...NO_PROGRAMS]))
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .join('\n');
    if (keys.length > 0 || redactCredentials(added) !== added) {
      await call(['reset', '--quiet']);
      throw refused(
        keys.length > 0
          ? `Non salvo in Git file che custodiscono chiavi o password: ${keys.join(', ')}. Vanno aggiunti a .gitignore`
          : 'Tra le modifiche c’è una chiave o un token: toglilo dal codice prima di salvare con Git',
      );
    }
    await call(['commit', '--file=-'], { input: message });
    return call(['show', '--stat', '--format=%h %s', 'HEAD']);
  }

  private async push(call: (args: string[]) => Promise<string>): Promise<string> {
    if (!this.policy().operations.push) {
      throw refused(
        'Su questo computer pubblicare con Git è spento. Si accende da un terminale di amministratore con "jarvis-computer allow push"',
      );
    }
    const branch = (await call(['branch', '--show-current'])).trim();
    if (!branch) throw invalid('Non c’è un ramo da pubblicare');
    const remote = (await call(['remote'])).split('\n')[0]?.trim();
    if (!remote) throw invalid('Questo progetto non ha un repository remoto');
    await call(['push', '--set-upstream', remote, branch]);
    return `Pubblicato il ramo ${branch} su ${remote}`;
  }

  /** The folder of a new project, empty or with what is in a repository. */
  async create(
    {
      name,
      folder,
      repository,
    }: { name: string; folder: string | null; repository: string | null },
    signal?: AbortSignal,
  ): Promise<{ path: string }> {
    if (/[\\/]/.test(name) || /^\.*$/.test(name)) throw invalid(`Nome non valido: ${name}`);
    const parent = folder ?? this.folders.default()?.path ?? '.';
    const { path: place } = await this.folders.resolve(path.join(parent, name), 'write');
    if (await exists(place)) throw invalid(`${place} esiste già`);
    if (repository) {
      if (!/^https:\/\/[^\s@]+$/.test(repository)) {
        throw invalid('Il repository va indicato con un indirizzo https senza credenziali');
      }
      const above = path.dirname(place);
      await mkdir(above, { recursive: true });
      await git({
        folder: above,
        args: ['clone', '--quiet', '--', repository, place],
        env: { GIT_ALLOW_PROTOCOL: 'https' },
        ...(signal ? { signal } : {}),
      });
      return { path: place };
    }
    await mkdir(place, { recursive: true });
    await git({ folder: place, args: ['init', '--quiet', '--initial-branch=main'] });
    return { path: place };
  }
}

/** The name of a branch or of a commit, which must not be read as an option. */
function reference(name: string): string {
  const wanted = name.trim();
  if (/^-/.test(wanted) || !/^[\p{L}\p{N}._/@^~{}#+-]+$/u.test(wanted)) {
    throw invalid(`Nome non valido per Git: ${name}`);
  }
  return wanted;
}
