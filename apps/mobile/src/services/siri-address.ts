import type { SiriCommandCreated } from '@jarvis/types';
import { secureStorage } from './secure-storage';
import { server } from './server';
import { onSessionEnd } from './session';

const KEY = 'jarvis-siri';

export interface SiriAddress {
  address: string;
  /** A new shortcut has been opened for it: one goes back to that. */
  isBegun: boolean;
}

/**
 * The address for the shortcut, which the server gives only once. It stays on this phone until the
 * shortcut has worked: while a person is in the other app, iOS can throw the page away and draw it again.
 */
export const siriAddress = {
  keep: ({ command, path }: SiriCommandCreated) =>
    secureStorage.set(KEY, `${command.createdAt} ${server.url}${path}`),
  /** Null when it was created elsewhere, or when another one has taken its place. */
  async read(createdAt: string): Promise<SiriAddress | null> {
    const [made, address, begun] = (await secureStorage.get(KEY))?.split(' ') ?? [];
    return made === createdAt && address ? { address, isBegun: begun !== undefined } : null;
  },
  async begin(): Promise<void> {
    const kept = (await secureStorage.get(KEY))?.split(' ').slice(0, 2);
    if (kept) await secureStorage.set(KEY, [...kept, 'begun'].join(' '));
  },
  forget: () => secureStorage.remove(KEY),
};
onSessionEnd(() => void siriAddress.forget());
