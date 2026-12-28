import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FileChange } from '@jarvis/types';
import { z } from 'zod';
import { exists } from './folders';
import { git, type GitRun } from './git';
import { invalid } from './problems';

const KEPT_DAYS = 14;
const MOST_CHANGES = 500;

/** Rebuilt by the tools of a project, so there is no need to keep them. */
const LEFT_OUT = `node_modules/
.venv/
venv/
__pycache__/
.next/
.nuxt/
.expo/
.gradle/
.vs/
.turbo/
.cache/
DerivedData/
Pods/
`;

/** Files are kept to the letter, whatever the settings of the person say. */
const EXACT = [
  '-c',
  'core.bare=false',
  '-c',
  'core.autocrlf=false',
  '-c',
  'core.safecrlf=false',
  '-c',
  'core.longpaths=true',
];

const RecordSchema = z.object({
  folder: z.string(),
  store: z.string(),
  before: z.string(),
  after: z.string(),
  at: z.string(),
});
type Snapshot = z.infer<typeof RecordSchema>;

/**
 * Photographs a folder before and after a task, in a Git of its own that the project never sees. It
 * serves to say what has changed, and to put it back.
 */
export class Snapshots {
  constructor(
    private readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private storeOf(folder: string): string {
    const name = createHash('sha256').update(folder.toLowerCase()).digest('hex').slice(0, 24);
    return path.join(this.root, `${name}.git`);
  }

  private call(folder: string, store: string, args: string[], more: Partial<GitRun> = {}) {
    return git({
      folder,
      args: [`--git-dir=${store}`, `--work-tree=${folder}`, ...EXACT, ...args],
      timeoutMs: 300_000,
      ...more,
    });
  }

  /** The state of a folder, as the name of a tree of Git. */
  async take(folder: string, signal?: AbortSignal): Promise<string> {
    const store = this.storeOf(folder);
    if (!(await exists(path.join(store, 'HEAD')))) {
      await mkdir(store, { recursive: true });
      await git({ folder: store, args: ['init', '--quiet', '--bare', '.'] });
      await writeFile(path.join(store, 'info', 'exclude'), LEFT_OUT);
    }
    const more = signal ? { signal } : {};
    await this.call(folder, store, ['add', '--all', '--ignore-errors'], more);
    return (await this.call(folder, store, ['write-tree'], more)).trim();
  }

  async changes(folder: string, before: string, after: string): Promise<FileChange[]> {
    if (before === after) return [];
    const compare = (format: string) =>
      this.call(folder, this.storeOf(folder), [
        'diff-tree',
        '-r',
        '-z',
        '--no-renames',
        format,
        before,
        after,
      ]);
    const kinds = new Map<string, FileChange['change']>();
    const letters = (await compare('--name-status')).split('\0');
    for (let index = 0; index + 1 < letters.length; index += 2) {
      const change = ({ A: 'added', D: 'deleted' } as const)[letters[index] ?? ''] ?? 'modified';
      kinds.set(letters[index + 1] ?? '', change);
    }
    return (await compare('--numstat'))
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [added = '', removed = '', ...name] = line.split('\t');
        const file = name.join('\t');
        return {
          path: file,
          change: kinds.get(file) ?? 'modified',
          // A file that is not text has a dash.
          added: Number(added) || 0,
          removed: Number(removed) || 0,
        };
      })
      .slice(0, MOST_CHANGES);
  }

  private recordOf(taskId: string): string {
    return path.join(this.root, `${taskId}.json`);
  }

  /** Keeps what is needed to undo a task. */
  async remember(taskId: string, folder: string, before: string, after: string): Promise<void> {
    const store = this.storeOf(folder);
    for (const [name, tree] of Object.entries({ before, after })) {
      // Without a name Git would throw the tree away when it cleans up.
      const commit = await this.call(folder, store, ['commit-tree', tree, '-m', taskId], {
        env: WHO,
      });
      await this.call(folder, store, [
        'update-ref',
        `refs/jarvis/${taskId}/${name}`,
        commit.trim(),
      ]);
    }
    const record: Snapshot = { folder, store, before, after, at: this.now().toISOString() };
    await writeFile(this.recordOf(taskId), JSON.stringify(record));
  }

  private async find(taskId: string): Promise<Snapshot> {
    const content = await readFile(this.recordOf(taskId), 'utf8').catch(() => null);
    if (content === null) {
      throw invalid('Le copie di quel lavoro non ci sono più: si conservano per due settimane');
    }
    return RecordSchema.parse(JSON.parse(content));
  }

  async folderOf(taskId: string): Promise<string> {
    return (await this.find(taskId)).folder;
  }

  /** Puts back only what the task had changed, unless somebody has worked on it since. */
  async undo(taskId: string): Promise<string[]> {
    const { folder, store, before, after } = await this.find(taskId);
    const changed = await this.changes(folder, before, after);
    const mine = new Set(changed.map((change) => change.path));
    const since = (await this.changes(folder, after, await this.take(folder))).filter((change) =>
      mine.has(change.path),
    );
    if (since.length > 0) {
      throw invalid(
        `Dopo quel lavoro questi file sono cambiati ancora, e annullare farebbe perdere il resto: ${since
          .map((change) => change.path)
          .join(', ')}`,
      );
    }
    const back = changed.filter((change) => change.change !== 'added');
    if (back.length > 0) {
      await this.call(
        folder,
        store,
        ['checkout', '--force', '--pathspec-from-file=-', '--pathspec-file-nul', before],
        {
          input: back.map((change) => change.path).join('\0'),
          env: { GIT_LITERAL_PATHSPECS: '1' },
        },
      );
    }
    for (const { path: file } of changed.filter((change) => change.change === 'added')) {
      await unlink(path.join(folder, file)).catch(() => undefined);
      await removeEmpty(folder, path.dirname(path.join(folder, file)));
    }
    await rm(this.recordOf(taskId), { force: true });
    return changed.map((change) => change.path);
  }

  async cleanUp(): Promise<void> {
    const oldest = this.now().getTime() - KEPT_DAYS * 86_400_000;
    const stores = new Map<string, string>();
    for (const name of await readdir(this.root).catch(() => [])) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(this.root, name);
      const { success, data } = RecordSchema.safeParse(
        JSON.parse(await readFile(file, 'utf8').catch(() => 'null')),
      );
      if (success && Date.parse(data.at) > oldest) continue;
      if (success && (await exists(data.store)) && (await exists(data.folder))) {
        for (const side of ['before', 'after']) {
          const ref = `refs/jarvis/${name.replace('.json', '')}/${side}`;
          await this.call(data.folder, data.store, ['update-ref', '-d', ref]).catch(
            () => undefined,
          );
        }
        stores.set(data.store, data.folder);
      }
      await rm(file, { force: true });
    }
    for (const [store, folder] of stores) {
      await this.call(folder, store, ['gc', '--quiet', '--prune=now']).catch(() => undefined);
    }
  }
}

const WHO = {
  GIT_AUTHOR_NAME: 'JARVIS',
  GIT_AUTHOR_EMAIL: 'jarvis@localhost',
  GIT_COMMITTER_NAME: 'JARVIS',
  GIT_COMMITTER_EMAIL: 'jarvis@localhost',
};

/** A folder made only for a file that is gone goes away with it. */
async function removeEmpty(root: string, folder: string): Promise<void> {
  for (let current = folder; current !== root; current = path.dirname(current)) {
    try {
      await rmdir(current);
    } catch {
      return;
    }
  }
}
