import { ConnectionError, isAppError, sleep } from '@jarvis/shared';
import { API, type Activity, type ComputerTask, type ComputerTaskEvent } from '@jarvis/types';
import { streamsHeld } from './events';
import { onScreen } from './on-screen';
import { api } from './session';

/** The last part of a path, whichever computer wrote it. */
export const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** How a task is, in the words used for everything that JARVIS does. */
export function stateOf({ status, result, finishedAt }: ComputerTask): Activity['status'] {
  if (!finishedAt) return 'working';
  if (status === 'stopped') return 'stopped';
  return status === 'completed' && !result?.exitCode ? 'done' : 'failed';
}

export const toActivity = (task: ComputerTask): Activity => ({
  id: task.id,
  kind: 'computer',
  title: task.title,
  detail: task.step,
  intent: null,
  agentId: null,
  status: stateOf(task),
  progress: null,
  conversationId: task.conversationId,
  goalId: null,
  startedAt: task.createdAt,
  finishedAt: task.finishedAt,
});

/** A computer sends its key only on an encrypted connection, or to itself. */
export const canBeLinkedTo = (server: string): boolean =>
  /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$)/.test(server);

/** What puts a whole JARVIS on a PC with Windows. The script says it too, in its first lines. */
export const INSTALL_LINE =
  'irm https://raw.githubusercontent.com/luzzo99/a/claude/fervent-johnson-sb79s5/infrastructure/windows/install.ps1 | iex';

/** What to paste in the terminal of a computer to link it. */
export const linkingLines = (system: 'windows' | 'unix', server: string, code: string): string =>
  system === 'windows'
    ? `& ([scriptblock]::Create((irm ${server}/computer/install.ps1))) -Server ${server} -Code ${code}`
    : [
        `curl -fsSLO ${server}/computer/jarvis-computer.mjs`,
        'node jarvis-computer.mjs folders add ~/Progetti --create',
        `node jarvis-computer.mjs link --server ${server} --code ${code}`,
        'node jarvis-computer.mjs run',
      ].join('\n');

const RETRY_MS = [1_000, 2_000, 5_000, 10_000] as const;
/** Where nothing arrives before the end of an answer. */
const POLL_MS = 3_000;

/** Follows a task until it ends, also when the connection falls or the app is hidden for a while. */
export async function followTask(
  id: string,
  onEvent: (event: ComputerTaskEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let failures = 0;
  while (!signal.aborted) {
    let isOver = false;
    const live = !streamsHeld();
    try {
      await api.stream(
        API.watchComputerTask,
        (event) => {
          failures = 0;
          if (event.type === 'task') isOver = event.task.finishedAt !== null;
          if (!signal.aborted) onEvent(event);
        },
        { params: { id }, query: { live } },
        { signal },
      );
    } catch (error) {
      if (signal.aborted) return;
      const mayPass =
        error instanceof ConnectionError || (isAppError(error) && error.status >= 500);
      if (!mayPass) throw error;
    }
    if (isOver) return;
    const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? POLL_MS;
    failures += 1;
    await sleep(live ? wait : POLL_MS, signal).catch(() => undefined);
    await onScreen();
  }
}
