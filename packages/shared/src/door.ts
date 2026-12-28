import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError, isAppError } from './errors';

/**
 * The door of a program: it opens only from inside its computer, for administrators and for the
 * account that runs it. It also keeps a second copy of the program from using the same folder.
 *
 * On Windows its name can be worked out by anybody, and another program could take it first. So the
 * two sides prove to each other that they know the same key.
 */

const WINDOWS = process.platform === 'win32';
const ANSWER_MS = 20_000;
const LONGEST_REQUEST = 4_096;
/** Some systems accept no more than this in the path of a socket. */
const LONGEST_SOCKET = 100;
const PROOF_LENGTH = 64;

/** The door of the program that keeps its files in this folder. */
export function doorOf(folder: string, program: string): string {
  const id = createHash('sha256').update(folder.toLowerCase()).digest('hex').slice(0, 16);
  if (WINDOWS) return `\\\\.\\pipe\\${program}-${id}`;
  const socket = join(folder, `${program}.sock`);
  return socket.length <= LONGEST_SOCKET ? socket : join(tmpdir(), `${program}-${id}.sock`);
}

/** Different for the two sides: what one has said is of no use to pretend to be the other. */
function prove(key: string, side: 'asks' | 'answers', nonce: string, text: string): string {
  return createHmac('sha256', key).update(`${side}\n${nonce}\n${text}`).digest('hex');
}

function same(one: string, other: string): boolean {
  return one.length === other.length && timingSafeEqual(Buffer.from(one), Buffer.from(other));
}

function listen(server: Server, door: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(door, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/**
 * Answers whoever knocks, until the server is closed. Null when the same program is already behind
 * the door. Only an `AppError` tells its reason to who has asked.
 */
export async function openDoor(
  door: string,
  key: string,
  answer: (request: string) => unknown,
): Promise<Server | null> {
  const reply = async (request: string): Promise<string> => {
    try {
      return JSON.stringify({ value: (request ? await answer(request) : null) ?? {} });
    } catch (error) {
      return JSON.stringify({ error: isAppError(error) ? error.message : 'Non è riuscito' });
    }
  };
  const server = createServer((socket) => {
    let line = '';
    socket.setEncoding('utf8');
    socket.setTimeout(ANSWER_MS, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('data', (text: string) => {
      line += text;
      const [, nonce = '', proof = '', request = ''] = /^(\w+) (\w+) (.*)\n$/.exec(line) ?? [];
      if (!proof && line.length < LONGEST_REQUEST) return;
      if (!same(proof, prove(key, 'asks', nonce, request))) {
        socket.destroy();
        return;
      }
      // The answer takes as long as it takes.
      socket.setTimeout(0);
      void reply(request).then((body) =>
        socket.end(`${prove(key, 'answers', nonce, body)}${body}`),
      );
    });
  });
  try {
    await listen(server, door);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    if ((await knock(door, key, '')) !== null) return null;
    // Left there by a program that did not have the time to close it.
    if (!WINDOWS) rmSync(door, { force: true });
    await listen(server, door);
  }
  return server;
}

/** The answer of the program behind the door. Null when nobody is there. */
export function knock(
  door: string,
  key: string,
  request: string,
  patienceMs = ANSWER_MS,
): Promise<unknown> {
  const nonce = randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    const socket = connect(door);
    let text = '';
    socket.setEncoding('utf8');
    socket.setTimeout(patienceMs, () => {
      socket.destroy();
      reject(new AppError('timeout', 'Il programma non risponde'));
    });
    socket.once('connect', () =>
      socket.write(`${nonce} ${prove(key, 'asks', nonce, request)} ${request}\n`),
    );
    socket.on('data', (part: string) => (text += part));
    socket.once('end', () => {
      const body = text.slice(PROOF_LENGTH);
      if (!same(text.slice(0, PROOF_LENGTH), prove(key, 'answers', nonce, body))) {
        reject(new AppError('conflict', 'Risponde un altro programma, che non è JARVIS'));
        return;
      }
      const { value, error } = JSON.parse(body) as { value?: unknown; error?: string };
      if (error === undefined) resolve(value);
      else reject(new AppError('conflict', error));
    });
    socket.once('error', ({ code, message }: NodeJS.ErrnoException) => {
      if (code === 'ENOENT' || code === 'ECONNREFUSED') resolve(null);
      else if (code === 'EPERM' || code === 'EACCES') {
        reject(new AppError('forbidden', 'Serve un terminale aperto come amministratore'));
      } else reject(new AppError('internal_error', message));
    });
  });
}
