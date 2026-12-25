import { Buffer } from './buffer';

type Chunk = string | Uint8Array;

/** The part of `node:stream` that the answers of the server use. */
export class Readable implements AsyncIterable<Chunk> {
  destroyed = false;
  private readonly listeners: (() => void)[] = [];
  private closed = false;

  constructor(
    private readonly source: AsyncIterable<Chunk> = { [Symbol.asyncIterator]: nothing },
  ) {}

  static from(source: AsyncIterable<Chunk>): Readable {
    return new Readable(source);
  }

  on(event: 'close', listener: () => void): this {
    if (event === 'close') this.listeners.push(listener);
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    this.close();
    return this;
  }

  /** Whoever stops reading, or reaches the end, closes it. */
  async *[Symbol.asyncIterator](): AsyncGenerator<Chunk> {
    try {
      for await (const chunk of this.source) {
        if (this.destroyed) return;
        yield chunk;
      }
    } finally {
      this.destroy();
    }
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.listeners) listener();
  }
}

async function* nothing(): AsyncGenerator<Chunk> {}

/** What is written comes out for whoever reads, in the same order. */
export class PassThrough extends Readable {
  writableEnded = false;
  /** Bytes that nobody has read yet. */
  writableLength = 0;
  private readonly waiting: Uint8Array[] = [];
  private wake: () => void = () => {};

  constructor() {
    super({ [Symbol.asyncIterator]: () => this.read() });
  }

  write(chunk: Chunk): boolean {
    if (this.writableEnded || this.destroyed) return false;
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    this.waiting.push(data);
    this.writableLength += data.length;
    this.wake();
    return true;
  }

  end(): this {
    this.writableEnded = true;
    this.wake();
    return this;
  }

  override destroy(): this {
    super.destroy();
    this.wake();
    return this;
  }

  private async *read(): AsyncGenerator<Chunk> {
    while (!this.destroyed) {
      const next = this.waiting.shift();
      if (next) {
        this.writableLength -= next.length;
        yield next;
      } else if (this.writableEnded) {
        return;
      } else {
        await new Promise<void>((resolve) => (this.wake = resolve));
      }
    }
  }
}
