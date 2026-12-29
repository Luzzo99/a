import { API, DEFAULT_SETTINGS, type SiriCommand, type UserSettings } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Linking, Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import SiriAsk from '../app/settings/siri-ask';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { announce } from '@/services/announce';
import { queryClient, refresh } from '@/services/query';
import { server as home } from '@/services/server';
import { endSession } from '@/services/session';
import { siriAddress } from '@/services/siri-address';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

/** The page with which the shortcut that asks JARVIS something through Siri is made by hand. */

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  Redirect: ({ href }: { href: string }) => {
    mockRouter.replace(href);
    return null;
  },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@/services/announce', () => ({ announce: jest.fn() }));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <SiriAsk />
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
configure({ asyncUtilTimeout: 5_000 });
const press = async (name: string | RegExp) =>
  userEvent.press((await screen.findAllByRole('button', { name, disabled: false })).at(-1)!);
const isApple = Platform.OS === 'ios';
const onIphone = isApple ? it : it.skip;
const PATH = '/v1/ask/jvs_0123456789012345678901234567890123456789abc';

let command: SiriCommand | null;
let settings: UserSettings;
/** Later than those that a test finds there. */
let made = 10;
const moment = (minute: number) => new Date(1_800_000_000_000 + minute * 60_000).toISOString();
const NEW: SiriCommand = {
  createdAt: moment(1),
  provedAt: null,
  lastUsedAt: null,
  isRenewed: false,
  problem: null,
  tellsAll: false,
};
const WEB = {
  scope: 'web:read' as const,
  title: 'Navigazione web',
  description: '',
  granted: false,
  grantedAt: null,
};
const change = async (next: Partial<SiriCommand>) => {
  command = { ...command!, ...next };
  await act(async () => void refresh(API.getSiri));
};
const turn = async (name: string, isOn: boolean) =>
  fireEvent(await screen.findByLabelText(name), 'valueChange', isOn);
/** The number that a step has in the page. */
const numberOf = (text: RegExp): string => {
  const step = screen.getByText(text).parent!.parent!;
  return String(within(step).getAllByText(/^\d+$/)[0]!.props.children);
};
const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);
let open: jest.SpyInstance;
beforeAll(async () => {
  await i18n.changeLanguage('it');
});
beforeEach(async () => {
  await signIn();
  await home.save('https://pc.example.ts.net');
  command = null;
  settings = DEFAULT_SETTINGS;
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue();
  jest.mocked(Clipboard.setStringAsync).mockClear();
  server.reset();
  server
    .on(API.getCapabilities, { ...capabilities, siri: true, webSearch: true })
    .on(API.getSettings, () => settings)
    .on(API.getSiri, () => ({ command }))
    .on(API.updateSiri, ({ body }) => {
      command = { ...command!, ...(body as { tellsAll: boolean }) };
      return { command };
    })
    .on(API.listPermissions, { items: [WEB] })
    .on(API.createSiri, () => {
      made += 1;
      command = { ...NEW, createdAt: moment(made), isRenewed: command?.provedAt != null };
      return { command, path: `${PATH}${made}` };
    })
    .on(API.removeSiri, () => {
      command = null;
      return undefined;
    });
});
afterAll(() => queryClient.clear());

onIphone('gives the address once, and keeps it while the person is in the other app', async () => {
  const first = await show();
  // Who it answers is said before there is anything to answer with.
  await screen.findByText(/^Risponde anche con l’iPhone bloccato/);
  await press('Crea l’indirizzo');
  await screen.findByText('Aspetto le prime parole dal comando.');
  await screen.findByText('https://pc.example.ts.net/…');
  // iOS has thrown the page away.
  await first.unmount();
  queryClient.clear();
  await show();
  await press('Copia e apri Comandi Rapidi');
  await waitFor(() => expect(open.mock.calls).toEqual([['shortcuts://create-shortcut']]));
  const address = `https://pc.example.ts.net${PATH}${made}`;
  expect(jest.mocked(Clipboard.setStringAsync).mock.calls).toEqual([[address]]);
  // Nobody can take half of it by hand.
  expect(screen.queryByText(new RegExp(PATH))).toBeNull();
});

onIphone('goes back to the shortcut that is half made, and not to another empty one', async () => {
  const first = await show();
  await press('Crea l’indirizzo');
  await press('Copia e apri Comandi Rapidi');
  await press('Torna a Comandi Rapidi');
  await waitFor(() => expect(open).toHaveBeenLastCalledWith('shortcuts://'));
  // The same after iOS has thrown the page away.
  await first.unmount();
  queryClient.clear();
  await show();
  await press('Torna a Comandi Rapidi');
  await waitFor(() => expect(open).toHaveBeenCalledTimes(3));
  expect(open).toHaveBeenLastCalledWith('shortcuts://');
  // Something has already asked: it has its name, and the step to do again is in there.
  await change({ problem: 'method' });
  await press('Copia e apri il comando');
  const named = 'shortcuts://open-shortcut?name=Chiedi%20a%20JARVIS';
  await waitFor(() => expect(open).toHaveBeenLastCalledWith(named));
  await change({ problem: null });
  await press('Comincia da un comando vuoto');
  await waitFor(() => expect(open).toHaveBeenLastCalledWith('shortcuts://create-shortcut'));
  await press('Copia');
  expect(open).toHaveBeenCalledTimes(5);
  expect(jest.mocked(Clipboard.setStringAsync)).toHaveBeenCalledTimes(6);
});

onIphone('says where to find Shortcuts again if it has been removed', async () => {
  await show();
  await press('Crea l’indirizzo');
  open.mockRejectedValue(new Error('no app'));
  await press('Copia e apri Comandi Rapidi');
  await waitFor(() =>
    expect(toasts()).toContain(
      'Comandi Rapidi non si apre. È un’app di Apple: se l’hai tolta, si riscarica gratis dall’App Store.',
    ),
  );
});

onIphone('says which step to do again, with the number it has in the page', async () => {
  await show();
  await press('Crea l’indirizzo');
  await screen.findByText('Aspetto le prime parole dal comando.');
  /** The first and the last step of each advice. */
  const advice = {
    action: [/e scrivi: contenuti$/, /^Tocca «Leggi testo»/, 'rifai i passi da * a *.'],
    address: [/scegli «Incolla»/, /scegli «Incolla»/, 'Svuota quel campo, poi rifai il passo *.'],
    method: [/^Tocca la freccetta/, /scegli «POST»/, 'Rifai i passi * e *.'],
    words: [/scegli «File»/, /poi «Input fornito»/, 'Rifai i passi * e *.'],
  } as const;
  const follows = async () => {
    for (const [problem, [first, last, words]] of Object.entries(advice)) {
      await change({ problem: problem as keyof typeof advice });
      await screen.findByText(first);
      const numbers = [numberOf(first), numberOf(last)];
      const expected = words.replaceAll('*', () => numbers.shift()!);
      // The steps of two advices may be the same: what is said is what changes.
      await waitFor(() => {
        const text = String(screen.getByText(/^Ci siamo quasi/).props.children);
        expect(text).toContain(expected);
        // Whoever does not see it finds out too.
        expect(announce).toHaveBeenLastCalledWith(text);
      });
    }
  };
  await follows();
  // With a new address in a shortcut that worked, too.
  await change({ problem: null, isRenewed: true });
  await screen.findByText(/^In «Ottieni contenuti di…» tocca l’indirizzo/);
  expect(screen.queryByText(/scegli «Incolla»/)).toBeNull();
  await follows();
});

onIphone('speaks as JARVIS speaks to this person, in what he will say through Siri', async () => {
  const first = await show();
  await screen.findByText(/per esempio: Dica, signore$/);
  screen.getByText('Richiedi Testo con Dica, signore');
  await first.unmount();
  queryClient.clear();
  settings = {
    ...DEFAULT_SETTINGS,
    personality: { ...DEFAULT_SETTINGS.personality, formal: false, address: '' },
  };
  await show();
  await screen.findByText(/per esempio: Dimmi, Anna$/);
  screen.getByText('Richiedi Testo con Dimmi, Anna');
});

onIphone('says what whoever holds the phone can do, in the mode that has been chosen', async () => {
  const first = await show();
  await screen.findByText(/^Aggiunge e sposta anche impegni e attività, e segna note/);
  await first.unmount();
  queryClient.clear();
  settings = { ...DEFAULT_SETTINGS, autonomyMode: 'manual' };
  command = { ...NEW, provedAt: moment(2), lastUsedAt: moment(3) };
  await show();
  await screen.findByText(/In modalità manuale, ogni modifica, ogni ricerca/);
  // It would change nothing: there each search is confirmed.
  await screen.findByLabelText('Può dire tutto ciò che sa');
  expect(screen.queryByLabelText('Navigazione web')).toBeNull();
});

onIphone('says that it works, and lets choose what it may tell and do', async () => {
  await show();
  await press('Crea l’indirizzo');
  await screen.findByText('Aspetto le prime parole dal comando.');
  // Nothing to choose before it is there.
  expect(screen.queryByText('Può dire tutto ciò che sa')).toBeNull();
  await change({ provedAt: moment(500), lastUsedAt: moment(500) });
  await screen.findByText('Funziona: JARVIS ti ha sentito.');
  screen.getByText(/^Ora blocca l’iPhone/);
  screen.getByText(/^Dice solo la tua giornata: .+\. Aggiunge e sposta anche impegni/);

  // The key is only in the shortcut.
  await waitFor(async () => expect(await siriAddress.read(command!.createdAt)).toBeNull());

  await turn('Può dire tutto ciò che sa', true);
  await waitFor(() => expect(command?.tellsAll).toBe(true));
  await waitFor(() => expect(screen.queryByText(/^Dice solo la tua giornata/)).toBeNull());
  await turn('Può dire tutto ciò che sa', false);
  await waitFor(() => expect(command?.tellsAll).toBe(false));
  server.on(API.setPermission, undefined);
  await turn('Navigazione web', true);
  await waitFor(() => expect(server.received(API.setPermission)).toHaveLength(1));

  await change({ lastUsedAt: new Date().toISOString() });
  await screen.findByText('Ultimo utilizzo: adesso');
  await waitFor(() => expect(screen.queryByText('Funziona: JARVIS ti ha sentito.')).toBeNull());
  expect(screen.queryByText(/^Ora blocca l’iPhone/)).toBeNull();
  await press('Rivedi tutti i passi');
  screen.getByText('Tocca «Richiedi input».');
  // Those that are done here are over, with their buttons.
  expect(screen.queryByText(/«Crea l’indirizzo»/)).toBeNull();
  expect(numberOf(/^Se ti chiede di descrivere il comando/)).toBe('1');
});

onIphone('does not ask for a permission that is there', async () => {
  command = { ...NEW, provedAt: moment(2), lastUsedAt: moment(3) };
  server.on(API.listPermissions, { items: [{ ...WEB, granted: true, grantedAt: moment(1) }] });
  await show();
  await screen.findByLabelText('Può dire tutto ciò che sa');
  await waitFor(() => expect(server.received(API.listPermissions)).toHaveLength(1));
  await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
  expect(screen.queryByLabelText('Navigazione web')).toBeNull();
});

onIphone('changes the address in the shortcut that is there already', async () => {
  command = { ...NEW, provedAt: moment(2), lastUsedAt: moment(3) };
  await show();
  await press('Crea un altro indirizzo');
  screen.getByText(/^Quello di prima smette subito di funzionare/);
  await press('Crea un altro indirizzo');
  await press('Copia e apri il comando');
  await waitFor(() =>
    expect(open.mock.calls).toEqual([['shortcuts://open-shortcut?name=Chiedi%20a%20JARVIS']]),
  );
  expect(screen.queryByText('Tocca «Richiedi input».')).toBeNull();
  // Who has thrown it away makes it again from the start.
  await press('Rifai il comando da capo');
  screen.getByText('Tocca «Richiedi input».');
  await screen.findByRole('button', { name: 'Copia e apri Comandi Rapidi' });
  await press('Scollega');
  await press('Scollega');
  await screen.findByRole('button', { name: 'Crea l’indirizzo' });
});

onIphone('does not promise to keep quiet what a new address goes on telling', async () => {
  command = { ...NEW, isRenewed: true, tellsAll: true };
  await show();
  const { props } = (await screen.findByLabelText('Può dire tutto ciò che sa')) as {
    props: { value?: boolean; on?: boolean };
  };
  expect(props.value ?? props.on).toBe(true);
  expect(screen.queryByText(/di te dice solo la giornata/)).toBeNull();
  await turn('Può dire tutto ciò che sa', false);
  await screen.findByText(/di te dice solo la giornata/);
  expect(command.tellsAll).toBe(false);
});

onIphone('shows no address that is not here, nor makes one that Siri could not reach', async () => {
  command = NEW;
  let page = await show();
  await screen.findByText(/^L’indirizzo si copia solo da dove/);
  // Another one is made there, without looking for it at the bottom of the page.
  await userEvent.press(screen.getAllByRole('button', { name: 'Crea un altro indirizzo' })[0]!);
  await screen.findByRole('button', { name: 'Copia e apri Comandi Rapidi' });
  await page.unmount();
  queryClient.clear();
  await home.save('http://192.168.1.20:3000');
  page = await show();
  await screen.findByText(/^Siri si collega solo a un indirizzo/);
  expect(screen.queryByRole('button', { name: /Crea/ })).toBeNull();
  // One that works keeps working: from here it can only be closed.
  await change({ provedAt: moment(2), lastUsedAt: moment(3) });
  await screen.findByText('Comando collegato');
  expect(screen.queryByRole('button', { name: /Crea/ })).toBeNull();
  await change({ provedAt: null, lastUsedAt: null });
  await screen.findByText(/^Siri si collega solo a un indirizzo/);
  await press('Scollega');
  await press('Scollega');
  await waitFor(() => expect(command).toBeNull());
});

onIphone('forgets the address with the session', async () => {
  await show();
  await press('Crea l’indirizzo');
  await screen.findByText('https://pc.example.ts.net/…');
  await act(async () => void (await endSession()));
  await signIn();
  queryClient.clear();
  await show();
  await screen.findByText(/^L’indirizzo si copia solo da dove/);
});

(isApple ? it.skip : it)(
  'elsewhere gives the steps to read, and what the server sees',
  async () => {
    await show();
    await screen.findByText(/^Il comando si prepara sull’iPhone/);
    screen.getByText('Tocca «Richiedi input».');
    expect(screen.queryByRole('button', { name: 'Crea l’indirizzo' })).toBeNull();
    command = NEW;
    await change({ problem: 'method' });
    await screen.findByText(/^Ci siamo quasi: il metodo/);
    // From here one could only switch off a shortcut that works.
    await change({ problem: null, provedAt: moment(2), lastUsedAt: moment(3) });
    await screen.findByText('Comando collegato');
    expect(screen.queryByRole('button', { name: 'Crea un altro indirizzo' })).toBeNull();
    await screen.findByRole('button', { name: 'Scollega' });
  },
);

it('is not there where Siri cannot reach the server', async () => {
  server.on(API.getCapabilities, { ...capabilities, siri: false });
  await show();
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/more'));
  expect(server.received(API.getSiri)).toEqual([]);
});
