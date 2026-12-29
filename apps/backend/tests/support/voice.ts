import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Speech } from '@jarvis/voice-engine/ears';
import type { Say } from '@jarvis/voice-engine/engine';
import { Remote, serve, type Port } from '@jarvis/voice-engine/remote';
import { earFiles, HUM_PACE, humFiles, recordingOf } from '@jarvis/voice-engine/testing';
import { wav } from '@jarvis/voice-engine/wav';
import type { ModelHome } from '../../src/voice/own-model';

function archiveOf(files: ReadonlyMap<string, Uint8Array>): Buffer {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-model-'));
  try {
    mkdirSync(join(folder, 'model'));
    for (const [name, data] of files) writeFileSync(join(folder, 'model', name), data);
    execFileSync('tar', ['-cjf', 'model.tar.bz2', 'model'], { cwd: folder });
    return readFileSync(join(folder, 'model.tar.bz2'));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
/** A small voice that hums, in an archive like that of the true one. */
export const humArchive = (files = humFiles()) =>
  archiveOf(new Map([...files, ['LICENSE', new TextEncoder().encode('MIT')]]));
/** Small ears that know four words, in an archive like that of the true ones. */
export const earArchive = () => archiveOf(earFiles());

/** Somebody who says these words, as the app sends it. */
export function wavOf(...recording: Parameters<typeof recordingOf>): Uint8Array {
  const { sound, rate } = recordingOf(...recording);
  return wav([sound], rate);
}

/** How many seconds it hums for a text that has no numbers. */
export const humSeconds = (text: string, speed = 1) =>
  (`<it>${text}</it>`.length * HUM_PACE) / (1.05 * speed) + 0.28;
/** How long a WAV file lasts. */
export const secondsOf = (file: ArrayBuffer | Uint8Array) => (file.byteLength - 44) / 2 / 44_100;

type Answer = (request: IncomingMessage, response: ServerResponse) => void;

/** Who publishes the archive. The first requests get other answers, when there are any. */
export class Publisher {
  /** From which byte each request began. */
  readonly asked: number[] = [];
  readonly answers: Answer[] = [];
  private server: Server | undefined;
  url = '';

  constructor(readonly archive: Buffer) {}

  async start(): Promise<this> {
    this.server = createServer((request, response) => {
      const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
      this.asked.push(from);
      (this.answers.shift() ?? this.give(from))(request, response);
    });
    await new Promise<void>((resolve) => {
      this.server?.listen(0, '127.0.0.1', resolve);
    });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/voice`;
    return this;
  }

  /** Everything from a byte, or up to `to`, where the connection falls. */
  give(from: number, to = this.archive.length): Answer {
    return (_request, response) => {
      const rest = this.archive.subarray(from);
      response.writeHead(from > 0 ? 206 : 200, { 'content-length': rest.length });
      if (to >= this.archive.length) response.end(rest);
      else {
        response.write(rest.subarray(0, to - from));
        // What has just arrived would be lost with the connection.
        setTimeout(() => response.destroy(), 50);
      }
    };
  }

  get source() {
    const { url, archive } = this;
    const sha256 = createHash('sha256').update(archive).digest('hex');
    return { url, size: archive.length, sha256 };
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}

const portOf = <Heard, Said>(port: MessagePort): Port<Heard, Said> => ({
  send: (message, transfer = []) => port.postMessage(message, { transfer }),
  listen: (listener) => {
    port.onmessage = ({ data }: MessageEvent<Heard>) => listener(data);
  },
});

/** A model that is all in the memory of the test, and that writes down what it is asked. */
class FakeHome<Asked, Answer> implements ModelHome<Asked, Answer> {
  readonly asked: Asked[] = [];
  opened = 0;
  closed = 0;
  removed = 0;
  /** How many of the things that it was asked nobody waits for any more. */
  stopped = 0;
  /** It will not be able to do what comes next. */
  breaks = false;
  /** To be called to go on with what is arriving. */
  arrive: (bytes: number, error?: Error) => void = () => undefined;

  constructor(
    public here: boolean,
    readonly size: number,
    private readonly answer: (asked: Asked) => Answer | Promise<Answer>,
  ) {}

  isReady(): Promise<boolean> {
    return Promise.resolve(this.here);
  }

  fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error));
      this.arrive = (bytes, error) => {
        onReceived(bytes);
        if (error) reject(error);
        else if (bytes >= this.size) resolve();
      };
    });
  }

  remove(): Promise<void> {
    this.removed += 1;
    return Promise.resolve();
  }

  open(): Remote<Asked, Answer> {
    this.opened += 1;
    const { port1, port2 } = new MessageChannel();
    serve<Asked, Answer>(portOf(port1), () =>
      Promise.resolve(async (asked, signal) => {
        signal.addEventListener('abort', () => (this.stopped += 1));
        if (this.breaks) throw new Error('It does not work any more');
        this.asked.push(asked);
        return this.answer(asked);
      }),
    );
    return new Remote(portOf(port2), () => {
      this.closed += 1;
      port1.close();
    });
  }
}

export class FakeVoiceHome extends FakeHome<Say, Uint8Array> {
  /** What is heard of a text: by itself nothing that could be played. */
  constructor(
    here = false,
    {
      size = 1_000,
      soundOf = (text) => new TextEncoder().encode(text),
    }: { size?: number; soundOf?: (text: string) => Uint8Array } = {},
  ) {
    super(here, size, ({ text }) => soundOf(text));
  }
}

export class FakeEarsHome extends FakeHome<Speech, string> {
  constructor(
    here = false,
    /** What is understood of each recording, one after the other. */
    public understood: (speech: Speech) => string | Promise<string> = () => 'Ciao',
  ) {
    super(here, 2_000, (speech) => this.understood(speech));
  }
}
