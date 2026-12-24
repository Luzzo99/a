import { API } from '@jarvis/types';
import { startBackgroundRefresh } from '@/services/background';
import { endSession, useSession } from '@/services/session';
import { system } from './fakes/notifications';
import { kept } from './fakes/secure-store';
import { settle, tokens, user } from './support';

jest.mock('expo-task-manager', () => {
  const tasks = new Map<string, () => Promise<number>>();
  return {
    tasks,
    defineTask: (name: string, run: () => Promise<number>) => void tasks.set(name, run),
  };
});
jest.mock('expo-background-task', () => {
  const system = { available: true, registered: new Map<string, { minimumInterval: number }>() };
  return {
    system,
    BackgroundTaskStatus: { Restricted: 1, Available: 2 },
    BackgroundTaskResult: { Success: 1, Failed: 2 },
    getStatusAsync: async () => (system.available ? 2 : 1),
    registerTaskAsync: async (name: string, options: { minimumInterval: number }) =>
      void system.registered.set(name, options),
    unregisterTaskAsync: async (name: string) => void system.registered.delete(name),
  };
});

const { tasks } = jest.requireMock<{ tasks: Map<string, () => Promise<number>> }>(
  'expo-task-manager',
);
const { system: background } = jest.requireMock<{
  system: { available: boolean; registered: Map<string, { minimumInterval: number }> };
}>('expo-background-task');
const [[name, run] = ['', async () => 0]] = tasks;

beforeEach(() => {
  background.available = true;
  background.registered.clear();
  system.reset();
  system.granted = true;
  server.reset();
  server
    .on(API.getMe, user)
    .on(API.getCapabilities, {
      version: '1',
      ai: 'demo',
      voiceRealtime: false,
      speech: false,
      webSearch: false,
      signUp: true,
      passwordReset: false,
      push: { ios: false, android: false },
      integrations: [],
    })
    .on(API.listUpcomingReminders, {
      items: [
        {
          automationId: '5d1a3f9e-6c0b-4b3e-9a55-000000000001',
          title: 'Piante',
          message: 'Annaffiare',
          at: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });
});

describe('the work in the background', () => {
  it('opens the session by itself, because no screen has done it', async () => {
    useSession.setState({ status: 'loading' });
    kept.set('jarvis-session', { value: JSON.stringify(tokens('kept')), options: null });
    expect(await run()).toBe(1);
    expect(system.scheduled.size).toBe(1);
  });

  it('says it failed when the server is not there, so the system tries again', async () => {
    server.offline = true;
    expect(await run()).toBe(2);
  });

  it('does nothing when nobody is signed in', async () => {
    await endSession();
    await settle();
    expect(await run()).toBe(1);
    expect(server.requests).toEqual([]);
  });

  it('is asked to the system only where it is allowed, and ends with the session', async () => {
    background.available = false;
    await startBackgroundRefresh();
    expect(background.registered.size).toBe(0);
    background.available = true;
    await startBackgroundRefresh();
    expect(background.registered.get(name)?.minimumInterval).toBeGreaterThanOrEqual(15);
    await endSession();
    await settle();
    expect(background.registered.size).toBe(0);
  });
});
