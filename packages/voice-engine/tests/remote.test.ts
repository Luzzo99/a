import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { afterEach, expect, it } from 'vitest';
import type { Say, VoiceEngine } from '../src/engine.ts';
import { RemoteVoice, serveVoice, type Port } from '../src/remote.ts';

const text = (words: string): Say => ({ text: words, voice: 'm3', language: 'it', speed: 1 });
const words = (audio: Uint8Array) => new TextDecoder().decode(audio);

const channels: MessageChannel[] = [];
afterEach(() => channels.splice(0).forEach(({ port1 }) => port1.close()));

const portOf = <Heard, Said>(port: MessagePort): Port<Heard, Said> => ({
  send: (message, transfer = []) => port.postMessage(message, transfer),
  listen: (listener) => port.on('message', listener),
});

/** A voice that repeats what it is told, once it is let speak. */
function start(open?: () => Promise<VoiceEngine>) {
  const channel = new MessageChannel();
  channels.push(channel);
  const begun: string[] = [];
  const speak: (() => void)[] = [];
  const engine: Pick<VoiceEngine, 'say'> = {
    async say({ text: said }: Say, signal?: AbortSignal) {
      begun.push(said);
      if (said === 'broken') throw new Error('It has lost its voice');
      await new Promise<void>((resolve, reject) => {
        speak.push(resolve);
        signal?.addEventListener('abort', () => reject(new Error('Stopped')));
      });
      return new TextEncoder().encode(said);
    },
  };
  serveVoice(portOf(channel.port1), open ?? (() => Promise.resolve(engine)));
  let ended = false;
  const voice = new RemoteVoice(portOf(channel.port2), () => (ended = true));
  return { voice, begun, speak, ended: () => ended };
}

it('says one text at a time, in the order in which they come', async () => {
  const { voice, begun, speak } = start();
  await voice.ready;
  const [first, second] = [voice.say(text('uno')), voice.say(text('due'))];
  await expect.poll(() => begun).toEqual(['uno']);
  speak[0]?.();
  expect(words(await first)).toBe('uno');
  await expect.poll(() => begun).toEqual(['uno', 'due']);
  speak[1]?.();
  expect(words(await second)).toBe('due');
});

it('leaves what nobody wants to hear any more', async () => {
  const { voice, begun, speak } = start();
  const connection = new AbortController();
  const [first, second] = ['uno', 'due'].map((one) => voice.say(text(one), connection.signal));
  const third = voice.say(text('tre'));
  await expect.poll(() => begun).toEqual(['uno']);
  connection.abort(new Error('Enough'));
  await expect(first).rejects.toThrow('Enough');
  await expect(second).rejects.toThrow('Enough');
  await expect(voice.say(text('no'), connection.signal)).rejects.toThrow('Enough');
  await expect.poll(() => begun.at(-1)).toBe('tre');
  speak.at(-1)?.();
  expect(words(await third)).toBe('tre');
});

it('tells what went wrong, and goes on', async () => {
  const { voice, begun, speak } = start();
  await expect(voice.say(text('broken'))).rejects.toThrow('It has lost its voice');
  const next = voice.say(text('uno'));
  await expect.poll(() => begun).toEqual(['broken', 'uno']);
  speak[0]?.();
  expect(words(await next)).toBe('uno');
});

it('fails at once when it cannot start, or is gone', async () => {
  const { voice } = start(() => Promise.reject(new Error('There is no voice')));
  await expect(voice.ready).rejects.toThrow('There is no voice');
  await expect(voice.say(text('uno'))).rejects.toThrow('There is no voice');

  const other = start();
  await other.voice.ready;
  const waiting = other.voice.say(text('uno'));
  other.voice.close();
  expect(other.ended()).toBe(true);
  await expect(waiting).rejects.toThrow('closed');
  await expect(other.voice.say(text('due'))).rejects.toThrow('closed');
});
