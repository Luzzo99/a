import { createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import path from 'node:path';
import { WINDOWS, type Places } from './places';
import { invalid } from './problems';

const ANSWER_MS = 20_000;

/** A door that opens only from inside the computer, for administrators and the account of JARVIS. */
export function doorOf({ state }: Places): string {
  if (!WINDOWS) return path.join(state, 'control.sock');
  const name = createHash('sha256').update(state.toLowerCase()).digest('hex').slice(0, 16);
  return `\\\\.\\pipe\\jarvis-computer-${name}`;
}

export type ControlRequest = 'status' | 'stop';

/** Answers `status` and `stop` typed on this computer. It also keeps a second copy from starting. */
export async function openDoor(
  places: Places,
  answer: (request: ControlRequest) => unknown,
): Promise<Server> {
  const door = doorOf(places);
  if ((await knock(places, 'status')) !== null) {
    throw invalid('JARVIS Computer è già in funzione');
  }
  if (!WINDOWS) {
    mkdirSync(places.state, { recursive: true });
    // Left there by a copy that did not have the time to close it.
    rmSync(door, { force: true });
  }
  const server = createServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.once('data', (request: string) => {
      const wanted = request.trim();
      if (wanted === 'status' || wanted === 'stop') socket.end(JSON.stringify(answer(wanted)));
      else socket.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(door, resolve);
  });
  return server;
}

/** Null when nobody is behind the door. */
export function knock(places: Places, request: ControlRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = connect(doorOf(places));
    let answer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(ANSWER_MS, () => socket.destroy(new Error('Nessuna risposta')));
    socket.once('connect', () => socket.write(`${request}\n`));
    socket.on('data', (text: string) => (answer += text));
    socket.once('end', () => {
      try {
        resolve(JSON.parse(answer));
      } catch {
        resolve({});
      }
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') resolve(null);
      else if (error.code === 'EPERM' || error.code === 'EACCES') {
        reject(invalid('Serve un terminale aperto come amministratore'));
      } else reject(error);
    });
  });
}
