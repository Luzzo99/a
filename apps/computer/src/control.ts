import { mkdirSync } from 'node:fs';
import type { Server } from 'node:net';
import { doorOf, knock as knockAt, openDoor as openAt } from '@jarvis/shared/door';
import type { Places } from './places';
import { invalid } from './problems';

/** The commands of JARVIS run with the same account: they could read any key. */
const NO_KEY = '';

const doorIn = ({ state }: Places) => doorOf(state, 'jarvis-computer');

export type ControlRequest = 'status' | 'stop';

/** Answers `status` and `stop` typed on this computer. It also keeps a second copy from starting. */
export async function openDoor(
  places: Places,
  answer: (request: ControlRequest) => unknown,
): Promise<Server> {
  mkdirSync(places.state, { recursive: true });
  const door = await openAt(doorIn(places), NO_KEY, (request) =>
    request === 'status' || request === 'stop' ? answer(request) : null,
  );
  if (!door) throw invalid('JARVIS Computer è già in funzione');
  return door;
}

/** Null when nobody is behind the door. */
export const knock = (places: Places, request: ControlRequest): Promise<unknown> =>
  knockAt(doorIn(places), NO_KEY, request);
