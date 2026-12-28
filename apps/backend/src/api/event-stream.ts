import { PassThrough } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Metrics } from '../core/metrics';

const HEARTBEAT_MS = 15_000;
/** Every minute, in case the news of a closed session got lost. */
const CHECK_EVERY_BEATS = 4;
/** Far more than the devices and the pages of one person. Beyond it the oldest one is closed. */
const MAX_PER_USER = 50;
/** A client that reads this slowly is disconnected: it gets a fresh snapshot when it returns. */
const MAX_BUFFER_BYTES = 1024 * 1024;

export type SendEvent = (event: object) => void;

/** Whether the client may go on listening. */
export interface StreamGuard {
  /** Who is listening, to count the streams of each one. */
  owner: string;
  /** Fails when it may not, for example because its session was closed. */
  check(): Promise<unknown>;
  /** Calls back as soon as the session is closed. */
  onClosed(callback: () => void): Promise<() => void>;
}

/** Answers with Server-Sent Events. Keeps track of the open ones to close them with the server. */
export class EventStreams {
  private readonly closing = new AbortController();
  private readonly byOwner = new Map<string, Set<AbortController>>();

  constructor(
    private readonly metrics: Metrics,
    private readonly heartbeatMs = HEARTBEAT_MS,
  ) {}

  /** `produce` writes events until it returns or the signal is aborted. */
  open(
    request: FastifyRequest,
    reply: FastifyReply,
    produce: (send: SendEvent, signal: AbortSignal) => Promise<void>,
    guard: StreamGuard,
  ): FastifyReply {
    const stream = new PassThrough();
    const gone = new AbortController();
    const signal = AbortSignal.any([gone.signal, this.closing.signal]);
    const write = (text: string) => {
      if (stream.destroyed || stream.writableEnded) return;
      stream.write(text);
      if (stream.writableLength > MAX_BUFFER_BYTES) stream.destroy();
    };

    let beats = 0;
    const heartbeat = setInterval(() => {
      write(': ping\n\n');
      beats += 1;
      if (beats % CHECK_EVERY_BEATS === 0) guard.check().catch(() => gone.abort());
    }, this.heartbeatMs);
    stream.on('close', () => gone.abort());
    this.metrics.openStreams.inc();
    const release = this.occupy(guard.owner, gone);

    void (async () => {
      let forget: (() => void) | undefined;
      try {
        // Sends the headers at once, so that the client knows it is connected.
        write(': ok\n\n');
        forget = await guard.onClosed(() => gone.abort());
        await produce((event) => write(`data: ${JSON.stringify(event)}\n\n`), signal);
      } catch (error) {
        if (!signal.aborted) request.log.error({ err: error }, 'event stream failed');
      } finally {
        forget?.();
        release();
        clearInterval(heartbeat);
        this.metrics.openStreams.dec();
        stream.end();
      }
    })();

    return reply
      .header('content-type', 'text/event-stream; charset=utf-8')
      .header('cache-control', 'no-cache, no-transform')
      .header('x-accel-buffering', 'no')
      .send(stream);
  }

  private occupy(owner: string, stream: AbortController): () => void {
    const mine = this.byOwner.get(owner) ?? new Set();
    this.byOwner.set(owner, mine.add(stream));
    const [oldest] = mine;
    if (oldest && mine.size > MAX_PER_USER) {
      mine.delete(oldest);
      oldest.abort();
    }
    return () => {
      mine.delete(stream);
      if (mine.size === 0 && this.byOwner.get(owner) === mine) this.byOwner.delete(owner);
    };
  }

  closeAll(): void {
    this.closing.abort();
  }
}

/** Resolves when the signal is aborted. */
export function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
