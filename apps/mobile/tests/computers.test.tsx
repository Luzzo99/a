import { AppError, ConnectionError } from '@jarvis/shared';
import {
  API,
  DEFAULT_SETTINGS,
  type Computer,
  type ComputerProfile,
  type ComputerTask,
  type ComputerTaskEvent,
  type IntegrationInfo,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import ComputerPage from '../app/computers/[id]';
import Computers from '../app/computers/index';
import LinkComputer from '../app/computers/link';
import TaskPage from '../app/computers/tasks/[id]';
import IntegrationPage from '../app/settings/integrations/[provider]';
import { DialogHost } from '@/components/feedback';
import { Going, useUnderway } from '@/components/underway';
import { i18n } from '@/i18n';
import { canBeLinkedTo, linkingLines, nameOf, stateOf } from '@/services/computers';
import { hrefOf } from '@/services/links';
import { queryClient } from '@/services/query';
import { server as address } from '@/services/server';
import { api } from '@/services/session';
import { useFeedback } from '@/stores/feedback';
import { signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  // The imports come before the line above.
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = (page: React.ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        {page}
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
/** A button that waits for something is there before it can be pressed. */
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name, disabled: false }));
const toasts = () => useFeedback.getState().toasts.map(({ tone, text }) => [tone, text]);

const id = (number: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(number).padStart(12, '0')}`;
const NOW = '2026-12-28T10:00:00.000Z';
const profile = (values: Partial<ComputerProfile> = {}): ComputerProfile => ({
  version: '0.1.0',
  platform: 'windows',
  system: 'Windows 11 Pro',
  account: 'jarvis',
  isolated: true,
  folders: [
    { path: 'C:\\Progetti', access: 'write' },
    { path: 'D:\\Documenti', access: 'read' },
  ],
  operations: { write: true, commands: true, claude: true, push: false },
  programs: {
    shell: 'PowerShell 5.1',
    git: '2.56.1',
    claude: '2.1.358',
    claudeReady: true,
    node: 'v22.24.0',
    python: null,
    dotnet: null,
  },
  ...values,
});
const computer = (values: Partial<Computer> = {}): Computer => ({
  id: id(1),
  name: 'MSI',
  online: true,
  lastSeenAt: NOW,
  createdAt: NOW,
  profile: profile(),
  ...values,
});
const task = (values: Partial<ComputerTask> = {}): ComputerTask => ({
  id: id(7),
  computerId: id(1),
  computerName: 'MSI',
  kind: 'code',
  title: 'Correggi l’errore del carrello',
  folder: 'C:\\Progetti\\negozio',
  status: 'running',
  step: 'Leggo src/carrello.ts',
  result: null,
  error: null,
  conversationId: id(9),
  undone: false,
  createdAt: NOW,
  finishedAt: null,
  ...values,
});
const done = (values: Partial<ComputerTask> = {}, result: Partial<ComputerTask['result']> = {}) =>
  task({
    status: 'completed',
    step: null,
    finishedAt: NOW,
    result: {
      text: 'Il totale ora **conta anche lo sconto**.',
      exitCode: null,
      changes: [
        { path: 'src/carrello.ts', change: 'modified', added: 4, removed: 1 },
        { path: 'tests/carrello.test.ts', change: 'added', added: 20, removed: 0 },
      ],
      undoable: true,
      session: 'una',
      refused: [],
      ...result,
    },
    ...values,
  });

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  queryClient.clear();
  jest.clearAllMocks();
  mockParams = {};
  useFeedback.setState({ toasts: [] });
  server.reset();
  server.on(API.getSettings, DEFAULT_SETTINGS);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => queryClient.clear());

describe('what links a computer', () => {
  it('goes only where nobody can read the key on its way', () => {
    expect(
      [
        'https://jarvis.example.com',
        'https://msi.tail1234.ts.net',
        'http://localhost:3000',
        'http://127.0.0.1:4750',
        'http://[::1]:3000',
      ].filter((url) => !canBeLinkedTo(url)),
    ).toEqual([]);
    expect(
      [
        'http://192.168.1.20:3000',
        'http://localhost.example.com',
        'http://127.0.0.1.example.com:80',
        'http://localhost:3000@example.com',
      ].filter(canBeLinkedTo),
    ).toEqual([]);
  });

  it('is one line for Windows, and the steps of the program elsewhere', () => {
    expect(linkingLines('windows', 'https://msi.ts.net', 'ABCD-EFGH')).toBe(
      '& ([scriptblock]::Create((irm https://msi.ts.net/computer/install.ps1))) -Server https://msi.ts.net -Code ABCD-EFGH',
    );
    expect(linkingLines('unix', 'https://msi.ts.net', 'ABCD-EFGH').split('\n')).toEqual([
      'curl -fsSLO https://msi.ts.net/computer/jarvis-computer.mjs',
      'node jarvis-computer.mjs folders add ~/Progetti --create',
      'node jarvis-computer.mjs link --server https://msi.ts.net --code ABCD-EFGH',
      'node jarvis-computer.mjs run',
    ]);
  });
});

it('reads paths and states whichever computer wrote them', () => {
  expect(['C:\\Progetti\\negozio', '/Users/anna/Progetti/negozio/', 'C:\\'].map(nameOf)).toEqual([
    'negozio',
    'negozio',
    'C:',
  ]);
  const failing = done({ kind: 'command' }, { exitCode: 1 });
  expect([task(), done(), failing, task({ status: 'stopped', finishedAt: NOW })].map(stateOf))
    // A command that ends badly has been carried out, and all the same did not succeed.
    .toEqual(['working', 'done', 'failed', 'stopped']);
});

it('opens from a notice', () => {
  expect(hrefOf({ screen: 'computers' })).toBe('/computers');
  expect(hrefOf({ screen: 'computers', taskId: id(7) })).toEqual({
    pathname: '/computers/tasks/[id]',
    params: { id: id(7) },
  });
});

describe('the computers', () => {
  it('says what they are for when there is none', async () => {
    server.on(API.listComputers, { items: [] });
    await show(<Computers />);
    expect(await screen.findByText('Nessun computer collegato')).toBeTruthy();
    fireEvent.press((await screen.findAllByRole('button', { name: 'Collega un computer' }))[1]!);
    expect(mockRouter.push).toHaveBeenCalledWith('/computers/link');
    expect(server.received(API.listComputerTasks)).toEqual([]);
  });

  it('shows what is going on and what was done, and stops everything at once', async () => {
    let active = [task()];
    const past = [
      done({ id: id(11) }),
      done({ id: id(12), kind: 'command', title: 'npm test' }, { exitCode: 1 }),
      done({ id: id(13), title: 'Aggiungi il tema scuro', undone: true }),
    ];
    server
      .on(API.listComputers, {
        items: [
          computer(),
          computer({ id: id(2), name: 'Portatile', online: false, lastSeenAt: NOW }),
        ],
      })
      .on(API.listComputerTasks, ({ query }) =>
        query.active
          ? { items: active, nextCursor: null }
          : { items: [...active, ...past], nextCursor: null },
      )
      .on(API.stopComputers, () => {
        const stopped = active.length;
        active = [];
        return { stopped };
      });
    await show(<Computers />);
    expect(await screen.findByRole('button', { name: /^MSI.*Windows 11 Pro/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Portatile.*Visto/ })).toBeTruthy();
    expect(screen.getByText('In linea')).toBeTruthy();
    expect(screen.getByText('Non in linea')).toBeTruthy();
    expect(await screen.findByText('Leggo src/carrello.ts')).toBeTruthy();
    // What is still going on is not told twice.
    expect(await screen.findByText(/^negozio · Fatto/)).toBeTruthy();
    expect(screen.getByText(/^negozio · Non riuscito/)).toBeTruthy();
    expect(screen.getByText(/^negozio · Annullato/)).toBeTruthy();
    expect(screen.getAllByText('Correggi l’errore del carrello')).toHaveLength(2);

    await press(/^npm test/);
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/computers/tasks/[id]',
      params: { id: id(12) },
    });
    await press('Ferma tutto');
    await waitFor(() => expect(toasts()).toEqual([['info', 'Fermato 1 lavoro']]));
    await waitFor(() => expect(screen.queryByText('Leggo src/carrello.ts')).toBeNull());
  });

  it('gives the older work a page at a time', async () => {
    server
      .on(API.listComputers, { items: [computer()] })
      .on(API.listComputerTasks, ({ query }) =>
        query.active
          ? { items: [], nextCursor: null }
          : query.cursor
            ? { items: [done({ id: id(12), title: 'Il primo lavoro' })], nextCursor: null }
            : { items: [done()], nextCursor: 'oltre' },
      );
    await show(<Computers />);
    await press('Mostra altri');
    expect(await screen.findByText('Il primo lavoro')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mostra altri' })).toBeNull();
  });
});

describe('a computer', () => {
  beforeEach(() => {
    mockParams = { id: id(1) };
  });

  it('says what JARVIS can do there, and where that is decided', async () => {
    server.on(API.listComputers, { items: [computer()] });
    await show(<ComputerPage />);
    expect(await screen.findByText(/con un account suo, «jarvis»/)).toBeTruthy();
    expect(screen.getByText('C:\\Progetti')).toBeTruthy();
    expect(screen.getByText('Lettura e scrittura')).toBeTruthy();
    expect(screen.getByText('Sola lettura')).toBeTruthy();
    expect(screen.getAllByLabelText('Consentito')).toHaveLength(3);
    expect(screen.getAllByLabelText('Non consentito')).toHaveLength(1);
    expect(screen.getByText(/si cambiano solo sul computer/)).toBeTruthy();
    expect(screen.getByText('PowerShell 5.1')).toBeTruthy();
    expect(screen.getAllByText('Non installato')).toHaveLength(2);
  });

  it('warns when it is not separated from who uses it, and when Claude Code cannot work', async () => {
    server.on(API.listComputers, {
      items: [
        computer({
          online: false,
          profile: profile({
            account: 'anna',
            isolated: false,
            folders: [],
            programs: { ...profile().programs, claudeReady: false },
          }),
        }),
      ],
    });
    await show(<ComputerPage />);
    expect(await screen.findByText(/con il tuo account, «anna»/)).toBeTruthy();
    expect(
      screen.getByText('Nessuna cartella autorizzata: si aggiungono sul computer.'),
    ).toBeTruthy();
    expect(screen.getByText(/^Serve l’accesso/)).toBeTruthy();
    expect(screen.getByText(/^Visto /)).toBeTruthy();
  });

  it('changes its name and goes away, after asking', async () => {
    let known = computer();
    server
      .on(API.listComputers, () => ({ items: [known] }))
      .on(API.renameComputer, ({ body }) => {
        known = { ...known, ...(body as { name: string }) };
        return known;
      })
      .on(API.removeComputer, () => undefined as never);
    await show(<ComputerPage />);
    await press('Cambia nome');
    await act(async () =>
      fireEvent.changeText(await screen.findByLabelText('Nome del computer'), 'PC dello studio'),
    );
    await press('Salva');
    expect((await screen.findAllByText('PC dello studio')).length).toBeGreaterThan(0);
    expect(server.received(API.renameComputer)).toMatchObject([
      { params: { id: id(1) }, body: { name: 'PC dello studio' } },
    ]);

    await press('Scollega');
    expect(await screen.findByText(/I lavori in corso su PC dello studio si fermano/)).toBeTruthy();
    expect(server.received(API.removeComputer)).toEqual([]);
    const buttons = await screen.findAllByRole('button', { name: 'Scollega' });
    fireEvent.press(buttons.at(-1)!);
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.removeComputer)).toMatchObject([{ params: { id: id(1) } }]);
  });

  it('is not there any more', async () => {
    server.on(API.listComputers, { items: [computer({ id: id(2) })] });
    await show(<ComputerPage />);
    expect(await screen.findByText(i18n.t('errors.codes.not_found'))).toBeTruthy();
  });
});

describe('linking', () => {
  const LINE = /-Server https:\/\/msi\.ts\.net -Code ABCD-EFGH$/;
  const code = (minutes = 10) => ({
    code: 'ABCD-EFGH',
    expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
  });
  const answersFrom = (url: string) => jest.spyOn(address, 'url', 'get').mockReturnValue(url);
  beforeEach(() => answersFrom('https://msi.ts.net'));

  it('asks for a code only when told to, and opens the computer that uses it', async () => {
    let items = [computer({ id: id(2), name: 'Portatile' })];
    server.on(API.listComputers, () => ({ items })).on(API.createComputerCode, () => code());
    await show(<LinkComputer />);
    await waitFor(() => expect(server.received(API.listComputers)).toHaveLength(1));
    expect(server.received(API.createComputerCode)).toEqual([]);
    await press('Crea il codice');
    expect(await screen.findByText(LINE)).toBeTruthy();
    expect(screen.getByText(/^Aspetto il computer/)).toBeTruthy();
    await press('Copia');
    expect(jest.mocked(Clipboard.setStringAsync).mock.calls[0]![0]).toMatch(LINE);

    await act(() => fireEvent.press(screen.getByRole('tab', { name: 'Mac o Linux' })));
    expect(screen.getByText(/^curl -fsSLO https:\/\/msi\.ts\.net\/computer/)).toBeTruthy();
    expect(server.received(API.createComputerCode)).toHaveLength(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();

    items = [...items, computer()];
    await act(() => queryClient.invalidateQueries());
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: '/computers/[id]',
        params: { id: id(1) },
      }),
    );
    expect(toasts()).toContainEqual(['success', '«MSI» è collegato']);
  });

  it('gives another code when the first one has expired', async () => {
    server.on(API.listComputers, { items: [] }).on(API.createComputerCode, () => code(-1));
    await show(<LinkComputer />);
    await press('Crea il codice');
    expect(await screen.findByText('Il codice è scaduto.')).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
    server.on(API.createComputerCode, () => code());
    await press('Crea un altro codice');
    expect(await screen.findByText(LINE)).toBeTruthy();
  });

  it('explains why it cannot be done from an address that is not protected', async () => {
    answersFrom('http://192.168.1.20:3000');
    server.on(API.listComputers, { items: [] });
    await show(<LinkComputer />);
    expect(await screen.findByText(/Qui JARVIS risponde da http:\/\/192\.168\.1\.20/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Crea il codice' })).toBeNull();
  });
});

describe('a task', () => {
  interface Followed {
    say: (event: ComputerTaskEvent) => Promise<void>;
    end: (error?: Error) => Promise<void>;
  }
  let followed: Followed[];
  /** The stream of the server, one for each time that the app asks. */
  const follow = () => {
    followed = [];
    jest.spyOn(api, 'stream').mockImplementation(
      (endpoint, onEvent, ...[, options]) =>
        new Promise<void>((resolve, reject) => {
          if (endpoint !== API.watchComputerTask) return;
          options?.signal?.addEventListener('abort', () => resolve());
          followed.push({
            say: (event) => act(async () => (onEvent as (event: ComputerTaskEvent) => void)(event)),
            end: (error) =>
              act(async () => {
                if (error) reject(error);
                else resolve();
              }),
          });
        }),
    );
  };
  const last = () => followed.at(-1)!;
  const open = async () => {
    follow();
    mockParams = { id: id(7) };
    await show(<TaskPage />);
    await waitFor(() => expect(followed).toHaveLength(1));
  };

  it('is seen while it goes on, and can be stopped', async () => {
    server.on(API.stopComputerTask, () => undefined as never);
    await open();
    await last().say({ type: 'task', task: task({ kind: 'command' }), output: 'Prova 1\n' });
    expect(screen.getByText('Leggo src/carrello.ts')).toBeTruthy();
    expect(screen.getByText('C:\\Progetti\\negozio')).toBeTruthy();
    await last().say({ type: 'output', text: 'Prova 2\n' });
    await last().say({ type: 'step', step: 'Eseguo le prove' });
    expect(screen.getByText('Prova 1\nProva 2')).toBeTruthy();
    expect(screen.getByText('Eseguo le prove')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annulla le modifiche' })).toBeNull();

    await press('Ferma il lavoro');
    await waitFor(() =>
      expect(server.received(API.stopComputerTask)).toMatchObject([{ params: { id: id(7) } }]),
    );
    await last().say({
      type: 'task',
      task: task({ status: 'stopped', finishedAt: NOW, error: null }),
      output: null,
    });
    expect(screen.getByText(/^Fermato/)).toBeTruthy();
    // What it had written is still there.
    expect(screen.getByText('Prova 1\nProva 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ferma il lavoro' })).toBeNull();
    await last().end();
    expect(followed).toHaveLength(1);
  });

  it('tells what has changed, and puts it back after asking', async () => {
    let known = done();
    server.on(API.undoComputerTask, () => {
      known = done({ undone: true });
      return { restored: ['src/carrello.ts', 'tests/carrello.test.ts'] };
    });
    await open();
    await last().say({ type: 'task', task: known, output: '' });
    await last().end();
    expect(screen.getByText(/conta anche lo sconto/)).toBeTruthy();
    expect(screen.getByText('src/carrello.ts')).toBeTruthy();
    expect(screen.getByText('+4 −1')).toBeTruthy();
    expect(screen.getByText('+20')).toBeTruthy();
    expect(screen.getByLabelText('Nuovo')).toBeTruthy();
    expect(screen.queryByText('Che cosa ha scritto')).toBeNull();

    await press('Annulla le modifiche');
    expect(await screen.findByText(/I file tornano com’erano/)).toBeTruthy();
    expect(server.received(API.undoComputerTask)).toEqual([]);
    const buttons = await screen.findAllByRole('button', { name: 'Annulla le modifiche' });
    fireEvent.press(buttons.at(-1)!);
    await waitFor(() => expect(toasts()).toEqual([['success', 'Ripristinati 2 file']]));
    await waitFor(() => expect(followed).toHaveLength(2));
    await last().say({ type: 'task', task: known, output: '' });
    expect(screen.getByText(/^Annullato/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annulla le modifiche' })).toBeNull();

    await press('Apri la conversazione');
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/chat/[id]',
      params: { id: id(9) },
    });
  });

  it('says why it did not succeed', async () => {
    await open();
    await last().say({
      type: 'task',
      task: done(
        { kind: 'command', title: 'npm test', conversationId: null },
        {
          text: '2 failed, 40 passed',
          exitCode: 1,
          changes: [],
          undoable: false,
          refused: ['git push: l’invio non è permesso su questo computer'],
        },
      ),
      output: '',
    });
    expect(screen.getByText(/^Non riuscito · codice 1/)).toBeTruthy();
    expect(screen.getByText('2 failed, 40 passed')).toBeTruthy();
    expect(screen.getByText(/l’invio non è permesso/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annulla le modifiche' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apri la conversazione' })).toBeNull();
  });

  it('shows the many files changed only to who asks for them', async () => {
    const changes = Array.from({ length: 30 }, (_, index) => ({
      path: `src/file-${index}.ts`,
      change: 'modified' as const,
      added: 1,
      removed: 0,
    }));
    await open();
    await last().say({ type: 'task', task: done({}, { changes }), output: '' });
    expect(screen.queryByText('src/file-29.ts')).toBeNull();
    await press('Mostrali tutti (30)');
    expect(await screen.findByText('src/file-29.ts')).toBeTruthy();
  });

  it('is found again when the connection falls, and gives up when it is not there', async () => {
    await open();
    await last().say({ type: 'task', task: task(), output: '' });
    await last().end(new ConnectionError('La rete è caduta'));
    await waitFor(() => expect(followed).toHaveLength(2), { timeout: 4_000 });
    // Meanwhile the page keeps what it knew.
    expect(screen.getByText('Leggo src/carrello.ts')).toBeTruthy();
    await last().say({ type: 'task', task: task({ step: 'Scrivo la prova' }), output: '' });
    expect(screen.getByText('Scrivo la prova')).toBeTruthy();
    await screen.unmount();

    await open();
    await last().end(new AppError('not_found', 'Lavoro non trovato'));
    expect(await screen.findByText('Lavoro non trovato')).toBeTruthy();
    expect(followed).toHaveLength(1);
  });
});

describe('elsewhere in the app', () => {
  function Conversation() {
    return <Going {...useUnderway(id(9), false)} />;
  }

  it('is followed from the conversation that asked for it', async () => {
    server
      .on(API.listApprovals, { items: [], nextCursor: null })
      .on(API.listGoals, { items: [], nextCursor: null })
      .on(API.listComputerTasks, {
        items: [
          task(),
          task({ id: id(8), title: 'Di un’altra conversazione', conversationId: null }),
        ],
        nextCursor: null,
      });
    await show(<Conversation />);
    fireEvent.press(await screen.findByText('Correggi l’errore del carrello'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/computers/tasks/[id]',
      params: { id: id(7) },
    });
    expect(screen.queryByText('Di un’altra conversazione')).toBeNull();
    expect(server.received(API.listComputerTasks)).toMatchObject([{ query: { active: 'true' } }]);
  });

  it('starts from the connected services too', async () => {
    const provider: IntegrationInfo = {
      provider: 'computer',
      name: 'Computer',
      description: 'I progetti e i programmi del tuo PC',
      authType: 'code',
      status: 'disconnected',
      accountLabel: null,
      connectedAt: null,
      lastError: null,
      permissions: [],
    };
    mockParams = { provider: 'computer' };
    server.on(API.listIntegrations, { items: [provider] });
    await show(<IntegrationPage />);
    await press('Collega un computer');
    expect(mockRouter.push).toHaveBeenLastCalledWith('/computers/link');

    server.on(API.listIntegrations, {
      items: [{ ...provider, status: 'connected', accountLabel: 'MSI', connectedAt: NOW }],
    });
    await act(() => queryClient.invalidateQueries());
    await press('Apri Computer');
    expect(mockRouter.push).toHaveBeenLastCalledWith('/computers');
  });
});
