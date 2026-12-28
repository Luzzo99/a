/**
 * Runs in a worker thread: gets a model of JARVIS ready, or works with it. Both take all the time of
 * who does them, and the server has others to answer.
 *
 * Node loads this file directly, also as TypeScript: it can import packages but not other files.
 */
import { closeSync, openSync, readSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import type { OwnModelName } from '@jarvis/types';
import { EarEngine } from '@jarvis/voice-engine/ears';
import { VoiceEngine, type Say } from '@jarvis/voice-engine/engine';
import { onnxRuntime } from '@jarvis/voice-engine/onnx';
import { prepareEars, prepareVoice } from '@jarvis/voice-engine/prepare';
import { serve, type Port, type Reply, type Request } from '@jarvis/voice-engine/remote';
import type { Recording } from '@jarvis/voice-engine/wav';
import * as ort from 'onnxruntime-web';

export type ModelTask =
  /** Ends when the model is ready: the list is written after all the rest. */
  | { type: 'prepare'; model: OwnModelName; archive: string; folder: string; list: string }
  | { type: 'work'; model: OwnModelName; folder: string; threads: number };

async function prepare({ model, archive, folder, list }: ModelTask & { type: 'prepare' }) {
  const file = openSync(archive, 'r');
  const ready = await { voice: prepareVoice, ears: prepareEars }[model](
    (buffer) => readSync(file, buffer),
    (name, pieces) => writeFile(join(folder, name), pieces),
  );
  closeSync(file);
  await writeFile(join(folder, list), JSON.stringify(ready));
}

function work({ model, folder, threads }: ModelTask & { type: 'work' }): void {
  // Once compiled, the files of ONNX Runtime are in a folder of their own.
  if (import.meta.url.endsWith('.js')) {
    ort.env.wasm.wasmPaths = new URL('./onnxruntime/', import.meta.url).href;
  }
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = 'error';
  const messages = parentPort as MessagePort;
  const port = <Asked, Answer>(): Port<Request<Asked>, Reply<Answer>> => ({
    send: (message, transfer = []) => messages.postMessage(message, transfer),
    listen: (listener) => messages.on('message', listener),
  });
  const read = (name: string) => readFile(join(folder, name));
  if (model === 'voice') {
    serve<Say, Uint8Array>(port(), async () => {
      const engine = await VoiceEngine.open(onnxRuntime(ort), read);
      return engine.say.bind(engine);
    });
  } else {
    serve<Recording, string>(port(), async () => {
      const engine = await EarEngine.open(onnxRuntime(ort), read);
      return engine.hear.bind(engine);
    });
  }
}

const task = workerData as ModelTask;
if (task.type === 'prepare') await prepare(task);
else work(task);
