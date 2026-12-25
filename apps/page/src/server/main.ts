import './polyfills';
import { silentLogger } from '@jarvis/shared';
import { z } from 'zod';
import { IsolatedRunner } from '../../../backend/src/core/isolated';
import type { AppLogger } from '../../../backend/src/core/logger';
import type { FromServer, ToServer } from '../messages';
import { ClaudeBridge } from './claude-bridge';
import { ClaudeChatModel, ClaudeWebSearch } from './claude-model';
import { deleteDatabase, openDatabase } from './database';
import type { Answer, PageServer } from './http';
import { startWorker } from './isolated';
import { createServer } from './server';

const post = (message: FromServer, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

/** The files downloaded, the database opened, its tables and the services ready. */
const STEPS = 7;

const MigrationsSchema = z.array(
  z.object({ name: z.string(), sql: z.string(), checksum: z.string() }),
);

/** Only the names of the faults: what a person writes does not belong in the console either. */
const report = (data: object, message?: string) => {
  const { err } = data as { err?: Error };
  // eslint-disable-next-line no-console -- it is the only place where a fault can be read
  console.warn(message, err?.name ?? '', err?.stack?.replace(/^.*?\n(?=\s+at )/s, '') ?? '');
};
const logger = { ...silentLogger, warn: report, error: report } as unknown as AppLogger;

const claude = new ClaudeBridge(post);
let server: PageServer | undefined;
const requests = new Map<number, AbortController>();

let tellWebSearch: (available: boolean) => void = () => {};
const webSearchKnown = new Promise<boolean>((resolve) => (tellWebSearch = resolve));

async function start({ files, keep }: Extract<ToServer, { type: 'start' }>): Promise<void> {
  const fetchFile = async (name: string) => {
    const response = await fetch(new URL(`server/${name}`, files));
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response;
  };
  const source = {
    module: (name: string) => WebAssembly.compileStreaming(fetchFile(name)),
    bytes: async (name: string) => (await fetchFile(name)).arrayBuffer(),
    json: async <T>(name: string, schema: z.ZodType<T>) =>
      schema.parse(await (await fetchFile(name)).json()),
  };
  let done = 0;
  const onStep = () => post({ type: 'progress', done: (done += 1) / STEPS });

  const [db, migrations, webSearch] = await Promise.all([
    openDatabase(source, { keep, onStep }),
    source.json('migrations.json', MigrationsSchema),
    webSearchKnown,
  ]);
  onStep();
  const created = await createServer({
    db,
    migrations,
    model: new ClaudeChatModel(claude.ask),
    webSearch: webSearch ? new ClaudeWebSearch(claude.ask) : null,
    isolated: new IsolatedRunner(startWorker),
    logger,
  });
  server = created.server;
  created.container.startWorkers();
  onStep();
  post({ type: 'ready' });
}

async function answer({ id, request }: Extract<ToServer, { type: 'request' }>): Promise<void> {
  const gone = new AbortController();
  requests.set(id, gone);
  const to: Answer = {
    head: (status, headers) => post({ type: 'answer.head', id, status, headers }),
    // A copy: what the server sends may be a part of something that it still needs.
    chunk: (data) => {
      const copy = data.slice();
      post({ type: 'answer.chunk', id, data: copy }, [copy.buffer]);
    },
    end: () => post({ type: 'answer.end', id }),
    broken: () => post({ type: 'answer.broken', id }),
  };
  await server?.handle(request, to, gone.signal);
  requests.delete(id);
}

const failed = (error: unknown) => {
  report({ err: error as Error }, 'the server did not start');
  post({ type: 'failed' });
};

self.addEventListener('message', ({ data }: MessageEvent<ToServer>) => {
  switch (data.type) {
    case 'start':
      start(data).catch(failed);
      return;
    case 'forget':
      deleteDatabase().then(() => post({ type: 'forgotten' }), failed);
      return;
    case 'request':
      void answer(data);
      return;
    case 'request.abort':
      requests.get(data.id)?.abort();
      return;
    case 'claude':
      tellWebSearch(data.webSearch);
      return;
    default:
      claude.receive(data);
  }
});
