/** What is asked to a model that works in a thread of its own, so that nobody else has to wait. */
export type Request<Asked> = { id: number; ask: Asked } | { id: number; stop: true };
/** Without a number they are about the model itself: it is ready, or it will never be. */
export type Reply<Answer> =
  { ready: true } | { id: number; answer: Answer } | { id?: number; problem: string };

/** How messages reach the other side: the threads of Node and of the browser do it differently. */
export interface Port<Heard, Said> {
  send: (message: Said, transfer?: ArrayBuffer[]) => void;
  listen: (listener: (message: Heard) => void) => void;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The side of the model: does one thing at a time, in the order in which they come. */
export function serve<Asked, Answer>(
  port: Port<Request<Asked>, Reply<Answer>>,
  open: () => Promise<(asked: Asked, signal: AbortSignal) => Promise<Answer>>,
): void {
  const waiting = new Map<number, AbortController>();
  const opened = open();
  let last = opened.then(
    () => port.send({ ready: true }),
    (error: unknown) => port.send({ problem: reasonOf(error) }),
  );
  port.listen((message) => {
    const { id } = message;
    if ('stop' in message) {
      waiting.get(id)?.abort();
      return;
    }
    const connection = new AbortController();
    waiting.set(id, connection);
    last = last.then(async () => {
      try {
        connection.signal.throwIfAborted();
        const answer = await (await opened)(message.ask, connection.signal);
        port.send(
          { id, answer },
          answer instanceof Uint8Array ? [answer.buffer as ArrayBuffer] : [],
        );
      } catch (error) {
        port.send({ id, problem: reasonOf(error) });
      } finally {
        waiting.delete(id);
      }
    });
  });
}

interface Waiting<Answer> {
  resolve: (answer: Answer) => void;
  reject: (reason: unknown) => void;
}

/** The side of who asks. */
export class Remote<Asked, Answer> {
  /** Fails when the model cannot start. */
  readonly ready: Promise<void>;
  private readonly port: Port<Reply<Answer>, Request<Asked>>;
  private readonly end: () => void;
  private readonly waiting = new Map<number, Waiting<Answer>>();
  private next = 0;
  /** Why it does not work any more. */
  private broken: Error | null = null;
  private break: (error: Error) => void = () => undefined;

  constructor(port: Port<Reply<Answer>, Request<Asked>>, end: () => void) {
    this.port = port;
    this.end = end;
    this.ready = new Promise((resolve, reject) => {
      this.break = reject;
      port.listen((message) => {
        if ('ready' in message) resolve();
        else if ('answer' in message) this.take(message.id)?.resolve(message.answer);
        else if (message.id !== undefined) {
          this.take(message.id)?.reject(new Error(message.problem));
        } else this.fail(new Error(message.problem));
      });
    });
    // Who asks something is told anyway.
    this.ready.catch(() => undefined);
  }

  private take(id: number) {
    const found = this.waiting.get(id);
    this.waiting.delete(id);
    return found;
  }

  async ask(asked: Asked, signal?: AbortSignal): Promise<Answer> {
    signal?.throwIfAborted();
    if (this.broken) throw this.broken;
    const id = this.next;
    this.next += 1;
    const answer = new Promise<Answer>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
    });
    const stop = () => {
      this.port.send({ id, stop: true });
      this.take(id)?.reject(signal?.reason);
    };
    signal?.addEventListener('abort', stop);
    this.port.send({ id, ask: asked });
    try {
      return await answer;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  }

  /** To be called when the thread is gone: nobody will answer. */
  fail(error: Error): void {
    this.broken ??= error;
    this.break(error);
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  close(): void {
    this.end();
    this.fail(new Error('It has been closed'));
  }
}
