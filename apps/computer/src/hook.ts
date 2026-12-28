import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { concernsAbout, type CommandConcern } from '@jarvis/permissions';
import { isAppError } from '@jarvis/shared';
import { z } from 'zod';
import { isInside, realPathOf, type Folders } from './folders';
import { refuseControls } from './files';
import { explain } from './problems';
import type { SecretFiles } from './secret-files';

const CONCERNS: Record<CommandConcern, string> = {
  delete: 'elimina file',
  history: 'può perdere lavoro salvato',
  publish: 'pubblica qualcosa',
  send: 'invia dati fuori dal computer',
  machine: 'cambia il computer',
  hidden: 'nasconde che cosa esegue',
};

export const concernsIn = (command: string): string[] =>
  concernsAbout(command).map((concern) => CONCERNS[concern]);

export const HookCallSchema = z.object({
  tool_name: z.string(),
  tool_input: z.record(z.string(), z.unknown()).default({}),
  cwd: z.string(),
});
export type HookCall = z.infer<typeof HookCallSchema>;

const READS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor']);

/**
 * Looks at what Claude Code is about to do, before it does it. Returns why it must not, or null. It
 * is the same rule that holds for JARVIS: what cannot be taken back is asked to the person.
 */
export async function judge(
  call: HookCall,
  folders: Folders,
  secrets: SecretFiles,
  /** The folder of the task: only what is in there can be put back. */
  root: string,
): Promise<string | null> {
  const { tool_name: tool, tool_input: input, cwd } = call;
  const text = (name: string) => (typeof input[name] === 'string' ? input[name] : null);
  if (SHELLS.has(tool)) {
    const command = text('command') ?? '';
    const concerns = concernsIn(command);
    if (concerns.length > 0) {
      return `Questo comando chiede prima il sì della persona: ${concerns.join(', ')}. Non cercare un altro modo di farlo: prosegui con il resto, e alla fine scrivi quale comando servirebbe e perché.`;
    }
    const secret = secrets.named(command);
    return secret && `${secret} serve a custodire chiavi o password: non leggerlo e non copiarlo.`;
  }
  const write = WRITES.has(tool);
  if (!write && !READS.has(tool)) return null;
  const named = text('file_path') ?? text('notebook_path') ?? text('path');
  if (!named) return null;
  const target = path.resolve(cwd, named);
  try {
    const real = await realPathOf(target);
    secrets.refuse(real);
    if (await isWorkingSpace(real, write)) return null;
    const { path: file } = await folders.resolve(target, write ? 'write' : 'read');
    if (!write) return null;
    if (!isInside(await realPathOf(root), file)) {
      return `${file} è fuori dalla cartella di questo lavoro, ${root}: lascialo com'è, e scrivi alla fine che cosa andrebbe cambiato.`;
    }
    refuseControls(file);
    return null;
  } catch (error) {
    if (isAppError(error)) return explain(error);
    throw error;
  }
}

/** Where Claude Code itself keeps long results, and its temporary files. */
async function isWorkingSpace(real: string, write: boolean): Promise<boolean> {
  const claude = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
  const spaces = [tmpdir(), ...(write ? [] : [path.join(claude, 'projects')])];
  for (const space of spaces) {
    if (isInside(await realPathOf(space), real)) return true;
  }
  return false;
}

/** What Claude Code expects to read from a hook that says no. */
export const refusal = (reason: string) =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  });
