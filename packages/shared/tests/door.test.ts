import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../src';
import { doorOf, knock, openDoor } from '../src/door';

const KEY = 'una chiave';
const WINDOWS = process.platform === 'win32';

describe('the door of a program', () => {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-porta-'));
  const door = doorOf(folder, 'prova');
  const open: Server[] = [];
  const answerWith = async (answer: (request: string) => unknown, key = KEY) => {
    const server = await openDoor(door, key, answer);
    if (server) open.push(server);
    return server;
  };
  afterEach(async () => {
    for (const server of open.splice(0)) await new Promise((resolve) => server.close(resolve));
  });

  it('carries a request in, and its answer out', async () => {
    await answerWith(async (request) => ({ heard: request, words: ['perché', 'no'] }));
    expect(await knock(door, KEY, 'stato --json')).toEqual({
      heard: 'stato --json',
      words: ['perché', 'no'],
    });
  });

  it('answers something even when there is nothing to say', async () => {
    await answerWith(() => undefined);
    expect(await knock(door, KEY, 'ferma')).toEqual({});
  });

  it('says when nobody is there', async () => {
    expect(await knock(door, KEY, 'stato')).toBeNull();
  });

  it('tells the reasons meant for people, and keeps the others for itself', async () => {
    await answerWith((request) => {
      if (request === 'codice') throw new AppError('conflict', 'Prima crea il tuo account');
      throw new Error('password=segreta');
    });
    await expect(knock(door, KEY, 'codice')).rejects.toThrow('Prima crea il tuo account');
    const reason = await knock(door, KEY, 'altro').catch((error: Error) => error.message);
    expect(reason).toBe('Non è riuscito');
  });

  it('lets in only one copy of the program', async () => {
    const asked: string[] = [];
    await answerWith((request) => asked.push(request));
    expect(await answerWith(() => 'la seconda')).toBeNull();
    // Looking whether somebody is there is not a request.
    expect(asked).toEqual([]);
  });

  it('opens again after a copy that had no time to close it', { skip: WINDOWS }, async () => {
    spawnSync(process.execPath, [
      '-e',
      `require('node:net').createServer().listen(process.argv[1], () => process.kill(process.pid, 'SIGKILL'))`,
      door,
    ]);
    expect(existsSync(door)).toBe(true);
    expect(await knock(door, KEY, 'stato')).toBeNull();
    expect(await answerWith(() => 'di nuovo')).not.toBeNull();
    expect(await knock(door, KEY, 'stato')).toBe('di nuovo');
  });

  it('does not listen to who does not know the key', async () => {
    const asked: string[] = [];
    await answerWith((request) => asked.push(request));
    await expect(knock(door, 'un’altra chiave', 'password')).rejects.toThrow('un altro programma');
    const words = await new Promise<string>((resolve) => {
      const socket = connect(door);
      let heard = '';
      socket.on('data', (part: Buffer) => (heard += part.toString()));
      socket.on('error', () => undefined);
      socket.once('close', () => resolve(heard));
      socket.write('password\n'.padStart(5_000, 'x'));
    });
    expect(words).toBe('');
    expect(asked).toEqual([]);
  });

  it('does not believe another program that has taken its place', async () => {
    const impostor = createServer((socket) => {
      socket.once('data', () => socket.end(`${'0'.repeat(64)}{"value":{"link":"https://falso"}}`));
    });
    open.push(impostor);
    await new Promise<void>((resolve) => impostor.listen(door, resolve));
    await expect(knock(door, KEY, 'password')).rejects.toThrow('un altro programma');
    await expect(openDoor(door, KEY, () => null)).rejects.toThrow('un altro programma');
  });

  it('does not wait forever', async () => {
    await answerWith(() => new Promise(() => undefined));
    await expect(knock(door, KEY, 'copia', 100)).rejects.toThrow('non risponde');
  });

  it('has a place also when the folder has a very long name', { skip: WINDOWS }, () => {
    const long = doorOf(join(folder, 'x'.repeat(120)), 'prova');
    expect(long.length).toBeLessThan(100);
    expect(long).not.toBe(doorOf(join(folder, 'y'.repeat(120)), 'prova'));
  });

  it('leaves nothing behind', { skip: WINDOWS }, async () => {
    await answerWith(() => null);
    expect(existsSync(door)).toBe(true);
    await new Promise((resolve) => open.splice(0)[0]?.close(resolve));
    expect(existsSync(door)).toBe(false);
    rmSync(folder, { recursive: true });
  });
});
