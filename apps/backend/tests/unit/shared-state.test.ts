import { randomUUID } from 'node:crypto';
import { silentLogger } from '@jarvis/shared';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus, RedisEventBus, type EventBus } from '../../src/core/bus';
import { MemoryKeyValueStore, RedisKeyValueStore, type KeyValueStore } from '../../src/core/kv';
import { eventually } from '../support/errors';

const url = process.env.TEST_REDIS_URL;
const connect = () => new Redis(url as string, { maxRetriesPerRequest: 1 });

const stores: [string, () => KeyValueStore][] = [
  ['in memory', () => new MemoryKeyValueStore()],
  ...(url
    ? [['on Redis', () => new RedisKeyValueStore(connect())] as [string, () => KeyValueStore]]
    : []),
];
const buses: [string, () => EventBus][] = [
  ['in memory', () => new MemoryEventBus(silentLogger)],
  ...(url
    ? [
        ['on Redis', () => new RedisEventBus(connect(), connect(), silentLogger)] as [
          string,
          () => EventBus,
        ],
      ]
    : []),
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each(stores)('key-value store %s', (_name, create) => {
  const kv = create();
  const key = () => `test:${randomUUID()}`;
  afterAll(() => kv.close());

  it('stores, appends and deletes', async () => {
    const name = key();
    expect(await kv.get(name)).toBeNull();
    await kv.append(name, 'uno', 60);
    await kv.append(name, ' due', 60);
    expect(await kv.get(name)).toBe('uno due');
    await kv.set(name, 'tre', 60);
    expect(await kv.get(name)).toBe('tre');
    await kv.delete(name);
    expect(await kv.get(name)).toBeNull();
    await kv.ping();
  });

  it('releases only what still holds the same value', async () => {
    const name = key();
    await kv.set(name, 'mio', 60);
    await kv.set(name, 'suo', 60);
    expect(await kv.release(name, 'mio')).toBe(false);
    expect(await kv.get(name)).toBe('suo');
    expect(await kv.release(name, 'suo')).toBe(true);
    expect(await kv.release(name, 'suo')).toBe(false);
    expect(await kv.get(name)).toBeNull();
  });

  it('forgets a value when its time is up', async () => {
    const name = key();
    await kv.set(name, 'breve', 1);
    expect(await kv.get(name)).toBe('breve');
    await wait(1_100);
    expect(await kv.get(name)).toBeNull();
  });

  it('gives a one-time value to a single caller', async () => {
    const name = key();
    await kv.set(name, 'codice', 60);
    const taken = await Promise.all(Array.from({ length: 8 }, () => kv.take(name)));
    expect(taken.filter((value) => value === 'codice')).toHaveLength(1);
  });

  it('counts without losing anything and starts again after the interval', async () => {
    const name = key();
    const counts = await Promise.all(Array.from({ length: 20 }, () => kv.increment(name, 1)));
    expect(counts.map(({ count }) => count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
    expect(counts.every(({ resetSeconds }) => resetSeconds === 1)).toBe(true);
    await wait(1_100);
    expect((await kv.increment(name, 1)).count).toBe(1);
  });
});

describe.each(buses)('event bus %s', (_name, create) => {
  const bus = create();
  afterAll(() => bus.close());

  it('delivers to whoever is listening to the channel', async () => {
    const [mine, other] = [randomUUID(), randomUUID()];
    const received: string[] = [];
    const stopFirst = await bus.subscribe(mine, (message) => received.push(`1:${message}`));
    const stopSecond = await bus.subscribe(mine, (message) => received.push(`2:${message}`));
    await bus.publish(other, 'per altri');
    await bus.publish(mine, 'a');
    await eventually(() => expect(received).toEqual(['1:a', '2:a']));
    stopFirst();
    await bus.publish(mine, 'b');
    await eventually(() => expect(received).toEqual(['1:a', '2:a', '2:b']));
    stopSecond();
    await bus.publish(mine, 'c');
    await wait(50);
    expect(received).toHaveLength(3);
  });

  it('keeps the order and survives a listener that fails', async () => {
    const channel = randomUUID();
    const received: string[] = [];
    await bus.subscribe(channel, () => {
      throw new Error('broken');
    });
    await bus.subscribe(channel, (message) => received.push(message));
    const messages = Array.from({ length: 50 }, (_, index) => String(index));
    for (const message of messages) await bus.publish(channel, message);
    await eventually(() => expect(received).toEqual(messages));
  });
});
