import { API, type ServerCapabilities } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';
import { readCapabilities } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { openBrowserEars } from '@/services/voice/browser-ears';
import { canHear, openEars, useCanHear, useOwnEars } from '@/services/voice/ears';
import { openOwnEars } from '@/services/voice/own-ears';
import { capabilities, signIn } from './support';

let mockBrowserCanHear = false;
let mockHasMicrophone = true;
jest.mock('@/services/voice/browser-ears', () => ({
  get browserCanHear() {
    return mockBrowserCanHear;
  },
  openBrowserEars: jest.fn(() => 'browser'),
}));
jest.mock('@/services/voice/microphone', () => ({
  get hasMicrophone() {
    return mockHasMicrophone;
  },
}));
jest.mock('@/services/voice/own-ears', () => ({ openOwnEars: jest.fn(() => 'own') }));

const listener = { onOpen: jest.fn(), onWords: jest.fn(), onClose: jest.fn() };
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: queryClient }, children);
const know = async (ears: ServerCapabilities['ears']) => {
  queryClient.clear();
  server.on(API.getCapabilities, { ...capabilities, ears });
  await readCapabilities();
};
beforeAll(() => signIn());
beforeEach(() => {
  mockBrowserCanHear = false;
  mockHasMicrophone = true;
});

const known = async () => {
  const { result } = await renderHook(() => [useCanHear(), useOwnEars()], { wrapper });
  return result.current;
};

it('JARVIS hears with his own ears where he has them, and with those of the browser otherwise', async () => {
  await know('ready');
  mockBrowserCanHear = true;
  expect(canHear()).toBe(true);
  expect(await known()).toEqual([true, true]);
  expect(openEars('it-IT', listener)).toBe('own');
  expect(openOwnEars).toHaveBeenCalledWith(listener);

  await know('absent');
  expect(canHear()).toBe(true);
  expect(await known()).toEqual([true, false]);
  expect(openEars('it-IT', listener)).toBe('browser');
  expect(openBrowserEars).toHaveBeenCalledWith('it-IT', listener);
});

it('nobody hears where there is neither the one nor the other', async () => {
  await know('absent');
  expect(canHear()).toBe(false);
  expect(await known()).toEqual([false, false]);
  // His ears are far from here, and nothing here can bring them a voice.
  await know('ready');
  mockHasMicrophone = false;
  expect(canHear()).toBe(false);
  expect(await known()).toEqual([false, false]);
  mockHasMicrophone = true;
  expect(canHear()).toBe(true);
});
