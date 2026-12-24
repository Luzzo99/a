import type { Scope } from '@jarvis/types';

/** A browser has neither the calendar nor the address book of the phone. */
export const allowDevice = (_scopes: Scope[]): Promise<boolean> => Promise.resolve(false);
export const runDeviceCommands = (): Promise<void> => Promise.resolve();
