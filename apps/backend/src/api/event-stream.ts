import { PassThrough } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Metrics } from '../core/metrics';

const HEARTBEAT_MS = 15_000;
/** A closed session must stop receiving events within this time. */
const CHECK_EVERY_BEATS = 4;
/** A client that reads this slowly is disconnected: it gets a fresh snapshot when it returns. */
const MAX_BUFFER_BYTES = 1024 * 1024;

export type SendEvent = (event: object) => void;

/** Answers with Server-Sent Events. Keeps track of the open ones to close them with the server. */
export class EventStreams {
  private readonly closing = new AbortController();

  constructor(
    private readonly metrics: Metrics,
    private readonly heartbeatMs = HEARTBEAT_MS,
  ) {}

  /**
   * `produce` writes events until it returns or the signal is aborted. `stillAllowed` fails when
   * the client may no longer listen, for example because its session was closed.
   */
  open(
    request: FastifyRequest,
    reply: FastifyReply,
    produce: (send: SendEvent, signal: AbortSignal) => Promise<void>,
    stillAllowed: () => Promise<unknown>,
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
      if (beats % CHECK_EVERY_BEATS === 0) stillAllowed().catch(() => gone.abort());
    }, this.heartbeatMs);
    stream.on('close', () => gone.abort());
    this.metrics.openStreams.inc();

    void (async () => {
      try {
        // Sends the headers at once, so that the client knows it is connected.
        write(': ok\n\n');
        await produce((event) => write(`data: ${JSON.stringify(event)}\n\n`), signal);
      } catch (error) {
        if (!signal.aborted) request.log.error({ err: error }, 'event stream failed');
      } finally {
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
