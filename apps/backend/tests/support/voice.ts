import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Say, VoiceEngine } from '@jarvis/voice-engine/engine';
import { RemoteVoice, serveVoice, type Port } from '@jarvis/voice-engine/remote';
import { HUM_PACE, humFiles } from '@jarvis/voice-engine/testing';
import type { VoiceHome } from '../../src/voice/natural-voice';

/** A small voice that hums, in an archive like that of the true one. */
export function humArchive(files = humFiles()): Buffer {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-hum-'));
  try {
    mkdirSync(join(folder, 'hum'));
    const all = new Map([...files, ['LICENSE', new TextEncoder().encode('MIT')]]);
    for (const [name, data] of all) writeFileSync(join(folder, 'hum', name), data);
    execFileSync('tar', ['-cjf', 'hum.tar.bz2', 'hum'], { cwd: folder });
    return readFileSync(join(folder, 'hum.tar.bz2'));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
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

/** A voice that is all in the memory of the test, and that writes down what it says. */
export class FakeVoiceHome implements VoiceHome {
  readonly size: number;
  readonly said: Say[] = [];
  opened = 0;
  closed = 0;
  removed = 0;
  /** The next text will not be said. */
  breaks = false;
  /** To be called to go on with what is arriving. */
  arrive: (bytes: number, error?: Error) => void = () => undefined;

  /** What is heard of a text: by itself nothing that could be played. */
  private readonly soundOf: (text: string) => Uint8Array;

  constructor(
    public here = false,
    {
      size = 1_000,
      soundOf = (text) => new TextEncoder().encode(text),
    }: { size?: number; soundOf?: (text: string) => Uint8Array } = {},
  ) {
    this.size = size;
    this.soundOf = soundOf;
  }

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

  open(): RemoteVoice {
    this.opened += 1;
    const { port1, port2 } = new MessageChannel();
    const engine: Pick<VoiceEngine, 'say'> = {
      say: (input) => {
        if (this.breaks) return Promise.reject(new Error('It has lost its voice'));
        this.said.push(input);
        return Promise.resolve(this.soundOf(input.text));
      },
    };
    serveVoice(portOf(port1), () => Promise.resolve(engine));
    return new RemoteVoice(portOf(port2), () => {
      this.closed += 1;
      port1.close();
    });
  }
}
