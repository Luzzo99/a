import { isAppError, truncate, type Clock } from '@jarvis/shared';
import type { JobQueue } from '../core/jobs';
import { say } from '../core/language';
import type { Database } from '../database/client';
import { getUser } from '../database/users';
import type { NotificationService } from '../notifications/notification-service';
import type { ComputerTasks, TaskRow } from '../tools/computers/computer-tasks';
import type { ChatService } from './chat-service';

const FIRST_WAIT_MS = 3_000;
const LONGEST_WAIT_MS = 60_000;
/** A conversation that waits for a confirmation may stay so for a day. */
const GIVE_UP_HOURS = 24;

/**
 * A task that lasted longer than the answer. When it ends the person is told, and JARVIS goes on
 * with the conversation by reading the outcome: it checks it, and says what was done.
 */
export class TaskFollowUp {
  constructor(
    private readonly options: {
      db: Database;
      tasks: ComputerTasks;
      chat: ChatService;
      notifications: NotificationService;
      jobs: JobQueue;
      clock: Clock;
    },
  ) {}

  async run(taskId: string, attempt: number): Promise<void> {
    const { db, tasks, chat, notifications, jobs, clock } = this.options;
    const { rows } = await db.query<{ user_id: string }>(
      'select user_id from computer_tasks where id = $1',
      [taskId],
    );
    const task = rows[0] && (await tasks.find(rows[0].user_id, taskId));
    if (!task?.follow_up || !task.finished_at) return;
    await notifications.notify(task.user_id, {
      kind: 'computer',
      text: (locale) => ({ title: titleOf(task, locale), body: truncate(task.title, 160) }),
      data: task.conversation_id
        ? { screen: 'chat', conversationId: task.conversation_id }
        : { screen: 'computers', taskId },
      dedupeKey: `computer-task:${taskId}`,
    });
    if (!task.conversation_id) return;
    try {
      const started = await chat.goOn(
        await getUser(db, task.user_id),
        task.conversation_id,
        { id: `task-${taskId}`, name: 'computer_task', arguments: JSON.stringify({ taskId }) },
        (tx) => tasks.takeFollowUp(tx, taskId),
      );
      if (started) return;
    } catch (error) {
      // Locked, without consent, or with today's tokens finished: the notification has to be enough.
      if (isAppError(error) && !error.retryable) return;
      throw error;
    }
    if (clock().getTime() - task.finished_at.getTime() > GIVE_UP_HOURS * 3_600_000) return;
    const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.min(attempt, 10));
    await jobs.enqueue(
      db,
      'computer.follow_up',
      { taskId, attempt: attempt + 1 },
      { runAt: new Date(clock().getTime() + wait) },
    );
  }
}

function titleOf(task: TaskRow, locale: 'it' | 'en'): string {
  const { computer_name: name, status, result } = task;
  if (status === 'stopped') {
    return say(locale, `Lavoro fermato su ${name}`, `Work stopped on ${name}`);
  }
  if (status === 'failed' || (result?.exitCode ?? 0) !== 0) {
    return say(locale, `Lavoro non riuscito su ${name}`, `Work failed on ${name}`);
  }
  return say(locale, `Lavoro finito su ${name}`, `Work finished on ${name}`);
}
