import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AppError } from '@jarvis/shared';
import { ComputerFolderSchema } from '@jarvis/types';
import { z } from 'zod';

const PolicySchema = z.object({
  /** The account made only for JARVIS. Null when the program runs with an ordinary one. */
  account: z.string().min(1).nullable().default(null),
  folders: z.array(ComputerFolderSchema).max(100).default([]),
  operations: z
    .object({
      write: z.boolean().default(true),
      commands: z.boolean().default(true),
      claude: z.boolean().default(true),
      push: z.boolean().default(false),
    })
    .prefault({}),
  limits: z
    .object({
      minutes: z.number().int().min(1).max(240).default(120),
      /** Tasks that go on at the same time. The others wait for their turn. */
      tasks: z.number().int().min(1).max(10).default(3),
    })
    .prefault({}),
  /** More files whose content must never leave this computer, such as `*.sqlite`. */
  secretFiles: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** How to start Claude Code, when it is not where its installer puts it. */
  claude: z.array(z.string().min(1)).min(1).nullable().default(null),
  /** Where Claude Code keeps its access and its conversations, when it came with JARVIS. */
  claudeFolder: z.string().min(1).nullable().default(null),
  /** Where the programs that came with JARVIS are, for a computer that does not have its own. */
  path: z.array(z.string().min(1)).max(20).default([]),
});
export type Policy = z.infer<typeof PolicySchema>;
export type Operation = keyof Policy['operations'];

export const OPERATIONS = ['write', 'commands', 'claude', 'push'] as const satisfies Operation[];

/**
 * What the owner of the computer allows. On Windows only an administrator can change the file:
 * neither the server nor whatever runs with the account of JARVIS.
 */
export class PolicyFile {
  private cached: { policy: Policy; mark: string } | null = null;

  constructor(readonly path: string) {}

  /** Read again as soon as it changes: what is forbidden stops at once. */
  read(): Policy {
    let mark: string;
    try {
      const { mtimeMs, size } = statSync(this.path);
      mark = `${mtimeMs}:${size}`;
    } catch (error) {
      if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new AppError(
          'forbidden',
          'Le regole si leggono solo da un terminale aperto come amministratore',
          { cause: error },
        );
      }
      // Without a file nothing is allowed.
      this.cached = null;
      return PolicySchema.parse({});
    }
    if (this.cached?.mark === mark) return this.cached.policy;
    const policy = this.parse();
    this.cached = { policy, mark };
    return policy;
  }

  private parse(): Policy {
    let content: unknown;
    try {
      content = JSON.parse(readFileSync(this.path, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new AppError('forbidden', `Il file delle regole ${this.path} non si legge`, {
        cause: error,
      });
    }
    const { success, data, error } = PolicySchema.safeParse(content);
    if (success) return data;
    throw new AppError(
      'forbidden',
      `Il file delle regole ${this.path} non è valido: ${error.issues.map((issue) => issue.path.join('.')).join(', ')}`,
    );
  }

  change(update: (policy: Policy) => Policy): Policy {
    const policy = PolicySchema.parse(update(this.read()));
    mkdirSync(path.dirname(this.path), { recursive: true });
    try {
      writeFileSync(this.path, `${JSON.stringify(policy, null, 2)}\n`);
    } catch (error) {
      if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new AppError(
          'forbidden',
          'Le regole si cambiano solo da un terminale aperto come amministratore',
          { cause: error },
        );
      }
      throw error;
    }
    this.cached = null;
    return policy;
  }
}
