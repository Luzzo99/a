import type { FromServer, PageFile, PageRequest, ToServer } from '../messages';

type FromAnswer = Extract<FromServer, { type: `answer.${string}` }>;

interface Waiting {
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
  body: ReadableStreamDefaultController<Uint8Array> | undefined;
}

/** These answers have no body, and the browser refuses one. */
const EMPTY = new Set([204, 205, 304]);

const interrupted = () => new TypeError('The server did not answer');

async function readFile(form: FormData): Promise<PageFile | null> {
  const file = form.get('file');
  if (!(file instanceof File)) return null;
  return { name: file.name, type: file.type, data: await file.arrayBuffer() };
}

/** Takes the requests of the app to the server that lives in the worker, and brings the answers. */
export class ServerLink {
  private readonly waiting = new Map<number, Waiting>();
  private last = 0;
  /** How many servers have gone away. */
  private gone = 0;

  constructor(private readonly post: (message: ToServer, transfer?: Transferable[]) => void) {}

  /** What `fetch` does with an address of the server. */
  async fetch(url: URL, init: RequestInit = {}): Promise<Response> {
    const { signal, body } = init;
    const { gone } = this;
    const request: PageRequest = {
      method: init.method ?? 'GET',
      url: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(new Headers(init.headers)),
      body: typeof body === 'string' ? body : null,
      file: body instanceof FormData ? await readFile(body) : null,
    };
    signal?.throwIfAborted();
    if (gone !== this.gone) throw interrupted();
    const id = (this.last += 1);
    return new Promise<Response>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, body: undefined });
      signal?.addEventListener(
        'abort',
        () => {
          this.stop(id);
          reject(signal.reason as Error);
        },
        { once: true },
      );
      this.post({ type: 'request', id, request }, request.file ? [request.file.data] : []);
    });
  }

  receive(message: FromAnswer): void {
    const { id } = message;
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    switch (message.type) {
      case 'answer.head': {
        const { status, headers } = message;
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            waiting.body = controller;
          },
          cancel: () => this.stop(id),
        });
        waiting.resolve(new Response(EMPTY.has(status) ? null : body, { status, headers }));
        return;
      }
      case 'answer.chunk':
        waiting.body?.enqueue(message.data);
        return;
      case 'answer.end':
        this.waiting.delete(id);
        waiting.body?.close();
        return;
      case 'answer.broken':
        this.break(id, waiting);
    }
  }

  /** The server has gone away, and nobody will bring the answers that are missing. */
  interrupt(): void {
    this.gone += 1;
    for (const [id, waiting] of this.waiting) this.break(id, waiting);
  }

  private break(id: number, { body, reject }: Waiting): void {
    this.waiting.delete(id);
    body?.error(interrupted());
    reject(interrupted());
  }

  /** The app no longer wants the answer. */
  private stop(id: number): void {
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    this.post({ type: 'request.abort', id });
    try {
      waiting.body?.error(new DOMException('Aborted', 'AbortError'));
    } catch {
      // Whoever was reading had already closed it.
    }
  }
}
