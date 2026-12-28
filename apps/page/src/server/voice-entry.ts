import { VoiceEngine, type Say } from '@jarvis/voice-engine/engine';
import { onnxRuntime } from '@jarvis/voice-engine/onnx';
import { serveVoice, type VoiceRequest } from '@jarvis/voice-engine/remote';
import * as ort from 'onnxruntime-web/wasm';
import { RUNTIME, type VoiceFiles } from './voice-list';
import { VoiceStore } from './voice-store';

/** Somebody has something to say, and is waiting. */
let isAwaited = false;

async function open({ id, files }: VoiceFiles): Promise<Pick<VoiceEngine, 'say'>> {
  const store = new VoiceStore(id);
  const read = async (name: string) => {
    const parts = files.find((file) => file.name === name)?.parts ?? [];
    const data = new Uint8Array(parts.reduce((sum, { size }) => sum + size, 0));
    let at = 0;
    for (const part of parts) {
      data.set(await store.read(part.name), at);
      at += part.size;
    }
    return data;
  };
  // Where there is not enough memory the browser closes the whole page, without a word: this number
  // says it to the next one.
  await store.setStarts((await store.starts()) + 1);
  ort.env.wasm.wasmBinary = await read(RUNTIME);
  // The others need permissions that a page inside another one does not have.
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const engine = await VoiceEngine.open(onnxRuntime(ort), read);
  let hasSpoken = false;
  const say = async (input: Say, signal?: AbortSignal) => {
    const audio = await engine.say(input, signal);
    // The first words take the rest of the memory: whoever has said them can say the others.
    if (!hasSpoken) await store.setStarts(0);
    hasSpoken = true;
    return audio;
  };
  // They also take more time than those that follow: better to say them while nobody is listening.
  if (!isAwaited) await say({ text: 'Sì.', voice: 'jarvis', language: 'it', speed: 1 });
  return { say };
}

// The first message says which files there are. What there is to say comes after.
self.addEventListener(
  'message',
  ({ data: files }: MessageEvent<VoiceFiles>) =>
    serveVoice(
      {
        send: (message, transfer = []) => self.postMessage(message, { transfer }),
        listen: (listener) =>
          self.addEventListener('message', ({ data }: MessageEvent<VoiceRequest>) => {
            isAwaited = true;
            listener(data);
          }),
      },
      () => open(files),
    ),
  { once: true },
);
