/**
 * Runs in a worker thread: gets the natural voice ready, or speaks with it. Both take all the time of
 * who does them, and the server has others to answer.
 *
 * Node loads this file directly, also as TypeScript: it can import packages but not other files.
 */
import { closeSync, openSync, readSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { VoiceEngine } from '@jarvis/voice-engine/engine';
import { onnxRuntime } from '@jarvis/voice-engine/onnx';
import { prepare } from '@jarvis/voice-engine/prepare';
import { serveVoice } from '@jarvis/voice-engine/remote';
import * as ort from 'onnxruntime-web';

export type VoiceTask =
  /** Ends when the voice is ready: the list is written after all the rest. */
  | { type: 'prepare'; archive: string; folder: string; list: string }
  | { type: 'speak'; folder: string; threads: number };

const task = workerData as VoiceTask;
if (task.type === 'prepare') {
  const { archive, folder, list } = task;
  const file = openSync(archive, 'r');
  const ready = await prepare(
    (buffer) => readSync(file, buffer),
    (name, data) => writeFile(join(folder, name), data),
  );
  closeSync(file);
  await writeFile(join(folder, list), JSON.stringify(ready));
} else {
  const { folder, threads } = task;
  const port = parentPort as MessagePort;
  // Once compiled, the files of ONNX Runtime are in a folder of their own.
  if (import.meta.url.endsWith('.js')) {
    ort.env.wasm.wasmPaths = new URL('./onnxruntime/', import.meta.url).href;
  }
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = 'error';
  serveVoice(
    {
      send: (message, transfer = []) => port.postMessage(message, transfer),
      listen: (listener) => port.on('message', listener),
    },
    () => VoiceEngine.open(onnxRuntime(ort), (name) => readFile(join(folder, name))),
  );
}
