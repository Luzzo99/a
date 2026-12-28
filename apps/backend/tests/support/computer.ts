import { API } from '@jarvis/types';
import type {
  ComputerCommand,
  ComputerProfile,
  ComputerRequestInput,
  ComputerRequestKind,
  ComputerRequestOutput,
  ComputerTaskResult,
  ComputerWork,
  TaskReport,
} from '@jarvis/types';
import type { ApiClient } from '@jarvis/shared';
import { eventually } from './errors';
import { randomAddress, type Harness, type TestUser } from './harness';

export const PROFILE: ComputerProfile = {
  version: '1.0.0',
  platform: 'windows',
  system: 'Windows 11 Pro',
  account: 'jarvis',
  isolated: true,
  folders: [
    { path: 'C:\\Progetti', access: 'write' },
    { path: 'D:\\Documenti', access: 'read' },
  ],
  operations: { write: true, commands: true, claude: true, push: true },
  programs: {
    shell: 'PowerShell 7.5',
    git: '2.52.0',
    claude: '2.1.0',
    claudeReady: true,
    node: '24.1.0',
    python: null,
    dotnet: null,
  },
};

type Answers = {
  [K in ComputerRequestKind]?: (
    input: ComputerRequestInput<K>,
  ) => ComputerRequestOutput<K> | Error | null;
};

/** The program that runs on a linked computer, as the server sees it. */
export class FakeComputer {
  /** Everything the server has sent on the channel. */
  readonly received: ComputerCommand[] = [];
  /** What it answers to each kind of request. Null leaves the server waiting. */
  readonly answers: Answers = {};
  /** What it does with a task, as soon as it arrives. */
  onTask: ((id: string, work: ComputerWork) => void) | null = null;
  onStop: ((id: string) => void) | null = null;
  readonly headers: Record<string, string>;
  private readonly api: ApiClient;
  private readonly numbers = new Map<string, number>();
  private channel: AbortController | null = null;
  /** Resolves when the server closes the channel, or it is closed here. */
  closed: Promise<void> = Promise.resolve();

  private constructor(
    server: Harness,
    readonly id: string,
    readonly name: string,
    readonly token: string,
    readonly profile: ComputerProfile,
  ) {
    this.api = server.client(token);
    this.headers = { authorization: `Bearer ${token}` };
  }

  /** What a person does: reads a code in the app, unless it is given, and types it on the computer. */
  static async link(
    server: Harness,
    { api }: TestUser,
    {
      name = 'MSI',
      profile = PROFILE,
      ...given
    }: { name?: string; profile?: ComputerProfile; code?: string } = {},
  ): Promise<FakeComputer> {
    const code = given.code ?? (await api.call(API.createComputerCode)).code;
    const { token, computerId } = await server
      .client(null, randomAddress())
      .call(API.linkComputer, { body: { code, name, profile } });
    return new FakeComputer(server, computerId, name, token, profile);
  }

  /** Opens the channel, and waits until the server is ready to use it. */
  async connect({ running = [] }: { running?: string[] } = {}): Promise<this> {
    this.channel?.abort();
    const channel = new AbortController();
    this.channel = channel;
    const ready = Promise.withResolvers<void>();
    this.closed = this.api
      .stream(
        API.followCommands,
        (command) => {
          this.received.push(command);
          if (command.type === 'ready') ready.resolve();
          else this.obey(command);
        },
        { body: { profile: this.profile, running } },
        { signal: channel.signal },
      )
      .catch((error: unknown) => {
        ready.reject(error);
      });
    await ready.promise;
    return this;
  }

  async disconnect(): Promise<void> {
    this.channel?.abort();
    await this.closed;
  }

  confirmPresence(): Promise<{ connected: boolean }> {
    return this.api.call(API.confirmPresence, { body: { profile: this.profile } });
  }

  unlink(): Promise<void> {
    return this.api.call(API.unlinkComputer);
  }

  private obey(command: ComputerCommand): void {
    if (command.type === 'task') this.onTask?.(command.id, command.work);
    if (command.type === 'stop') this.onStop?.(command.id);
    if (command.type !== 'request') return;
    const { id, kind, input } = command;
    const answer = this.answers[kind] as ((input: unknown) => unknown) | undefined;
    const output = answer ? answer(input) : new Error(`Non so fare "${kind}"`);
    if (output === null) return;
    void this.api
      .call(API.answerRequest, {
        params: { id },
        body: output instanceof Error ? { ok: false, error: output.message } : { ok: true, output },
      })
      // The server may have stopped waiting.
      .catch(() => undefined);
  }

  /** The requests received, of one kind. */
  requests<K extends ComputerRequestKind>(kind: K): ComputerRequestInput<K>[] {
    return this.received.flatMap((command) =>
      command.type === 'request' && command.kind === kind
        ? [command.input as ComputerRequestInput<K>]
        : [],
    );
  }

  get tasks(): { id: string; work: ComputerWork }[] {
    return this.received.flatMap((command) =>
      command.type === 'task' ? [{ id: command.id, work: command.work }] : [],
    );
  }

  /** Waits for the next task and gives its id. */
  async nextTask(count = 1): Promise<string> {
    await eventually(() => {
      if (this.tasks.length < count) throw new Error('No task has arrived');
    });
    return this.tasks[count - 1]?.id as string;
  }

  /** Says what a task has written, or how it ended. */
  async report(
    taskId: string,
    { output = '', step = null, end = null }: Partial<Omit<TaskReport, 'number'>>,
  ): Promise<{ next: number; stop: boolean }> {
    const number = this.numbers.get(taskId) ?? 0;
    const answer = await this.api.call(API.reportTask, {
      params: { id: taskId },
      body: { number, output, step, end },
    });
    this.numbers.set(taskId, answer.next);
    return answer;
  }

  finish(
    taskId: string,
    result: Partial<ComputerTaskResult> = {},
    output = '',
  ): Promise<{ next: number; stop: boolean }> {
    return this.report(taskId, {
      output,
      end: { status: 'completed', error: null, result: resultOf(result) },
    });
  }

  stopTask(taskId: string): Promise<{ next: number; stop: boolean }> {
    return this.report(taskId, {
      end: { status: 'stopped', error: null, result: resultOf({ exitCode: null }) },
    });
  }
}

export const resultOf = (result: Partial<ComputerTaskResult> = {}): ComputerTaskResult => ({
  text: '',
  exitCode: 0,
  changes: [],
  undoable: false,
  session: null,
  refused: [],
  ...result,
});
