import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { afterEach, expect, it } from 'vitest';
import { Remote, serve, type Port } from '../src/remote.ts';

type Speak = (text: string, signal: AbortSignal) => Promise<Uint8Array>;
const words = (audio: Uint8Array) => new TextDecoder().decode(audio);

const channels: MessageChannel[] = [];
afterEach(() => channels.splice(0).forEach(({ port1 }) => port1.close()));

const portOf = <Heard, Said>(port: MessagePort): Port<Heard, Said> => ({
  send: (message, transfer = []) => port.postMessage(message, transfer),
  listen: (listener) => port.on('message', listener),
});

/** A voice that repeats what it is told, once it is let speak. */
function start(open?: () => Promise<Speak>) {
  const channel = new MessageChannel();
  channels.push(channel);
  const begun: string[] = [];
  const speak: (() => void)[] = [];
  const say: Speak = async (said, signal) => {
    begun.push(said);
    if (said === 'broken') throw new Error('It has lost its voice');
    await new Promise<void>((resolve, reject) => {
      speak.push(resolve);
      signal.addEventListener('abort', () => reject(new Error('Stopped')));
    });
    return new TextEncoder().encode(said);
  };
  serve<string, Uint8Array>(portOf(channel.port1), open ?? (() => Promise.resolve(say)));
  let ended = false;
  const voice = new Remote<string, Uint8Array>(portOf(channel.port2), () => (ended = true));
  return { voice, begun, speak, ended: () => ended };
}

it('says one text at a time, in the order in which they come', async () => {
  const { voice, begun, speak } = start();
  await voice.ready;
  const [first, second] = [voice.ask('uno'), voice.ask('due')];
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
  const [first, second] = ['uno', 'due'].map((one) => voice.ask(one, connection.signal));
  const third = voice.ask('tre');
  await expect.poll(() => begun).toEqual(['uno']);
  connection.abort(new Error('Enough'));
  await expect(first).rejects.toThrow('Enough');
  await expect(second).rejects.toThrow('Enough');
  await expect(voice.ask('no', connection.signal)).rejects.toThrow('Enough');
  await expect.poll(() => begun.at(-1)).toBe('tre');
  speak.at(-1)?.();
  expect(words(await third)).toBe('tre');
});

it('tells what went wrong, and goes on', async () => {
  const { voice, begun, speak } = start();
  await expect(voice.ask('broken')).rejects.toThrow('It has lost its voice');
  const next = voice.ask('uno');
  await expect.poll(() => begun).toEqual(['broken', 'uno']);
  speak[0]?.();
  expect(words(await next)).toBe('uno');
});

it('fails at once when it cannot start, or is gone', async () => {
  const { voice } = start(() => Promise.reject(new Error('There is no voice')));
  await expect(voice.ready).rejects.toThrow('There is no voice');
  await expect(voice.ask('uno')).rejects.toThrow('There is no voice');

  const other = start();
  await other.voice.ready;
  const waiting = other.voice.ask('uno');
  other.voice.close();
  expect(other.ended()).toBe(true);
  await expect(waiting).rejects.toThrow('closed');
  await expect(other.voice.ask('due')).rejects.toThrow('closed');
});
