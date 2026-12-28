import './polyfills';
import { ClaudeChatModel, ClaudeWebSearch } from '@jarvis/ai-engine';
import { silentLogger } from '@jarvis/shared';
import { z } from 'zod';
import { IsolatedRunner } from '../../../backend/src/core/isolated';
import type { AppLogger } from '../../../backend/src/core/logger';
import type { FromServer, ToServer } from '../messages';
import { ClaudeBridge } from './claude-bridge';
import { openDatabase } from './database';
import { BrowserStore, TakenError } from './disk';
import { RequestLine } from './http';
import { startWorker } from './isolated';
import { createServer } from './server';
import { PageVoice } from './voice';
import { VoiceFilesSchema } from './voice-list';

const post = (message: FromServer, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

/** What a page may ask in one go is 256 KB, all included. */
const MAX_BYTES = 250_000;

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
/** The app asks for something only once the server is ready. */
let line: RequestLine | undefined;
/** Before then there is nothing to save. */
let save = () => Promise.resolve();

type Abilities = Pick<Extract<ToServer, { type: 'claude' }>, 'webSearch' | 'photos'>;
let tellAbilities: (abilities: Abilities) => void = () => {};
const abilitiesKnown = new Promise<Abilities>((resolve) => (tellAbilities = resolve));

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
  const onWait = () => post({ type: 'waiting' });

  const [{ db, saved }, migrations, voice, { webSearch, photos }] = await Promise.all([
    openDatabase(source, { keep, onStep, onWait, onTrouble }),
    source.json('migrations.json', MigrationsSchema),
    source.json('../voice/voice.json', VoiceFilesSchema),
    abilitiesKnown,
  ]);
  onStep();
  const { container, server } = await createServer({
    db,
    saved,
    migrations,
    model: new ClaudeChatModel(claude.ask, { maxBytes: MAX_BYTES }),
    webSearch: webSearch ? new ClaudeWebSearch(claude.ask) : null,
    photos,
    isolated: new IsolatedRunner(startWorker),
    // Where nothing is kept it would have to be downloaded every time.
    ...(keep &&
      voice.files.length > 0 && { voiceHome: new PageVoice(voice, new URL('voice/', files)) }),
    logger,
  });
  line = new RequestLine(server, post);
  save = saved;
  container.startWorkers();
  onStep();
  post({ type: 'ready' });
}

/** Told once: what comes after can only be done again if it goes well by itself. */
let troubled = false;
const onTrouble = (error: unknown) => {
  if (error instanceof TakenError) return post({ type: 'taken' });
  report({ err: error as Error }, 'the data are not kept');
  if (!troubled) post({ type: 'unsaved' });
  troubled = true;
};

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
      BrowserStore.forget().then(() => post({ type: 'forgotten' }), failed);
      return;
    case 'stop':
      void save().then(() => post({ type: 'stopped' }));
      return;
    case 'request':
    case 'request.abort':
      void line?.receive(data);
      return;
    case 'claude':
      tellAbilities(data);
      return;
    default:
      claude.receive(data);
  }
});
