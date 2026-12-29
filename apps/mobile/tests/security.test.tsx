import { AppError } from '@jarvis/shared';
import {
  API,
  DEFAULT_SETTINGS,
  STANDALONE_ACCOUNT,
  type AuditEntry,
  type Dashboard,
  type SecurityOverview,
  type Session,
  type UserEvent,
  type UserSettings,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import type * as React from 'react';
import { Linking } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import Login from '../app/(auth)/login';
import ChangePassword from '../app/settings/password';
import SecondFactor from '../app/settings/second-factor';
import Security from '../app/settings/security';
import { DialogHost } from '@/components/feedback';
import { LockNotice } from '@/components/lock';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { followUserEvents } from '@/services/events';
import { queryClient } from '@/services/query';
import { api, endSession, useSession } from '@/services/session';
import { useFeedback } from '@/stores/feedback';
import { capabilities, session, signIn, user } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  Link: () => null,
  useFocusEffect: () => undefined,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0 },
  getEnrolledLevelAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));
jest.mock('@/components/nucleus', () => ({ Nucleus: () => null }));
let mockHasMouse = false;
jest.mock('@/services/voice/platform', () => ({
  allowMicrophone: jest.fn(),
  get hasMouse() {
    return mockHasMouse;
  },
}));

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

const press = async (name: string | RegExp) =>
  userEvent.press((await screen.findAllByRole('button', { name, disabled: false })).at(-1)!);
const write = async (label: string, text: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), text);
const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const SAFE: SecurityOverview = {
  lockedAt: null,
  secondFactor: { enabledAt: daysAgo(10), recoveryCodes: 10 },
  passwordKnown: null,
  failedSignIns: 0,
  tools: { total: 76, off: 0, always: 0 },
  services: [],
  computers: 0,
  siri: null,
};
const HERE: Session = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-000000000001',
  deviceName: 'iPhone di Anna',
  platform: 'ios',
  appVersion: '1.0.0',
  ip: '192.0.2.1',
  createdAt: daysAgo(3),
  lastSeenAt: daysAgo(0),
  current: true,
};
const TABLET: Session = {
  ...HERE,
  id: '5d1a3f9e-6c0b-4b3e-9a55-000000000002',
  deviceName: 'Vecchio iPad',
  lastSeenAt: daysAgo(45),
  current: false,
};
const ENTRY: AuditEntry = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-000000000003',
  actor: 'user',
  action: 'security.locked',
  target: null,
  outcome: 'success',
  metadata: {},
  createdAt: daysAgo(1),
};
const DASHBOARD: Dashboard = {
  lockedAt: null,
  approvals: [],
  activities: [],
  history: [],
  projects: [],
  reminders: [],
  todos: [],
  conversations: [],
  memories: [],
  memoryCount: 0,
  toolCount: 76,
  agentCount: 11,
  finance: null,
  usage: {
    day: '2026-12-28',
    tokens: { used: 0, limit: 1_000 },
    voiceSeconds: { used: 0, limit: 60 },
  },
  unreadNotifications: 0,
};

let overview: SecurityOverview;
let settings: UserSettings;
let sessions: Session[];

beforeEach(async () => {
  jest.clearAllMocks();
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  mockHasMouse = false;
  overview = SAFE;
  settings = DEFAULT_SETTINGS;
  sessions = [HERE];
  jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(0);
  jest.mocked(LocalAuthentication.authenticateAsync).mockResolvedValue({ success: true });
  await i18n.changeLanguage('it');
  await signIn();
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.getSecurity, () => overview)
    .on(API.listSessions, () => ({ items: sessions }))
    .on(API.getSettings, () => settings)
    .on(API.updateSettings, ({ body }) => {
      settings = { ...settings, ...(body as Partial<UserSettings>) };
      return settings;
    })
    .on(API.getDashboard, () => ({ ...DASHBOARD, lockedAt: overview.lockedAt }))
    .on(API.listAudit, { items: [ENTRY], nextCursor: null })
    .on(API.listTools, { items: [] });
  await readCapabilities();
});
afterAll(() => queryClient.clear());

describe('the page about security', () => {
  it('says that all is well, and shows what decides who gets in and what JARVIS may do', async () => {
    overview = {
      ...SAFE,
      tools: { total: 76, off: 2, always: 1 },
      services: ['Google'],
      computers: 1,
      siri: { lastUsedAt: daysAgo(0) },
    };
    await show(<Security />);
    await screen.findByText('Tutto in ordine');
    expect(screen.queryByText('Da sistemare')).toBeNull();
    screen.getByText('Blocco immediato');
    screen.getByText('Un dispositivo fermo da 60 giorni deve accedere di nuovo.');
    screen.getByText('Questo dispositivo');
    screen.getByText('Assistita');
    screen.getByText('3 eccezioni');
    screen.getByText('Google');
    screen.getByText('1 collegato');
    await screen.findByText('JARVIS bloccato');
    expect(server.received(API.listAudit)[0]?.query).toMatchObject({ limit: '5' });

    for (const [name, href] of [
      ['Cambia password', '/settings/password'],
      [/^Secondo fattore/, '/settings/second-factor'],
      [/^Comando di Siri/, '/settings/siri-ask'],
      [/^Autonomia/, '/settings/autonomy'],
      [/^Strumenti e permessi/, '/settings/tools'],
      [/^Servizi collegati/, '/settings/integrations'],
      [/^Computer/, '/computers'],
      ['Tutto il registro', '/settings/audit'],
    ] as const) {
      await press(name);
      expect(mockRouter.push).toHaveBeenLastCalledWith(href);
    }
  });

  it('puts first what is not safe, and leads to where it is put right', async () => {
    overview = {
      ...SAFE,
      secondFactor: { enabledAt: null, recoveryCodes: 0 },
      passwordKnown: { at: daysAgo(0), device: 'Chrome su Windows' },
      failedSignIns: 7,
    };
    sessions = [HERE, TABLET];
    jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(3);
    server.on(API.revokeSession, () => {
      sessions = [HERE];
      return undefined;
    });
    await show(<Security />);
    await screen.findByText('Da sistemare');
    expect(screen.queryByText('Tutto in ordine')).toBeNull();
    screen.getByText('Chrome su Windows, adesso: password giusta, codice no. Cambiala.');
    await press(/^Qualcuno conosce la tua password/);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/password');
    await press(/^7 accessi sbagliati/);
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/settings/audit',
      params: { area: 'auth' },
    });
    await press(/^Attiva il secondo fattore/);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/second-factor');

    // It asks who is there before protecting what is asked with it.
    await press(/^Proteggi le conferme/);
    await waitFor(() => expect(settings.biometricApprovals).toBe(true));
    expect(LocalAuthentication.authenticateAsync).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Proteggi le conferme')).toBeNull());

    await press(/^Vecchio iPad è ancora collegato/);
    await press('Scollega');
    await waitFor(() =>
      expect(server.received(API.revokeSession)[0]?.params).toEqual({ id: TABLET.id }),
    );
    await waitFor(() => expect(screen.queryByText(/Vecchio iPad/)).toBeNull());
  });

  it('leaves the protection as it is if it is not who it should be', async () => {
    jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(3);
    jest
      .mocked(LocalAuthentication.authenticateAsync)
      .mockResolvedValue({ success: false, error: 'user_cancel' });
    await show(<Security />);
    await press(/^Proteggi le conferme/);
    await waitFor(() => expect(LocalAuthentication.authenticateAsync).toHaveBeenCalled());
    expect(server.received(API.updateSettings)).toEqual([]);
  });

  it('warns when the recovery codes are about to finish', async () => {
    overview = { ...SAFE, secondFactor: { enabledAt: daysAgo(10), recoveryCodes: 1 } };
    await show(<Security />);
    await press(/^Resta un codice di recupero/);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/second-factor');
  });

  it.each([true, false])('says what sending the others away does to Siri: %s', async (hasSiri) => {
    sessions = [HERE, TABLET];
    overview = { ...SAFE, siri: hasSiri ? { lastUsedAt: null } : null };
    const said = () =>
      screen.queryAllByText(/Se il comando di Siri è stato preparato da lì/).length;
    const page = await show(<Security />);
    await press('Scollega tutti gli altri');
    await screen.findByText(/^Su tutti gli altri dispositivi servirà di nuovo la password/);
    expect(said()).toBe(hasSiri ? 1 : 0);
    await page.unmount();
    useFeedback.setState({ dialog: null });
    // A new password sends them away too.
    await show(<ChangePassword />);
    await screen.findByText('Gli altri dispositivi dovranno accedere di nuovo.');
    await waitFor(() => expect(said()).toBe(hasSiri ? 1 : 0));
  });

  it('changes how long a device stays signed in', async () => {
    await show(<Security />);
    await press(/^Durata degli accessi/);
    await userEvent.press(await screen.findByRole('radio', { name: '7 giorni' }));
    await screen.findByText('Un dispositivo fermo da 7 giorni deve accedere di nuovo.');
    expect(server.received(API.updateSettings).map(({ body }) => body)).toEqual([
      { sessionDays: 7 },
    ]);
  });

  it('inside a page keeps only what has a use there', async () => {
    server.on(API.getCapabilities, { ...capabilities, ai: 'claude', standalone: true });
    queryClient.clear();
    await readCapabilities();
    overview = { ...SAFE, secondFactor: { enabledAt: null, recoveryCodes: 0 } };
    await show(<Security />);
    await screen.findByText('Blocco immediato');
    screen.getByText('Che cosa può fare JARVIS');
    await screen.findByText('JARVIS bloccato');
    for (const missing of [
      'Da sistemare',
      'Tutto in ordine',
      'Chi può entrare',
      'Dispositivi collegati',
      'Servizi collegati',
      'Computer',
    ]) {
      expect(screen.queryByText(missing)).toBeNull();
    }
  });
});

describe('the lock', () => {
  beforeEach(() => {
    server
      .on(API.lockJarvis, () => {
        overview = { ...overview, lockedAt: daysAgo(0) };
        return { lockedAt: overview.lockedAt!, stopped: 2 };
      })
      .on(API.unlockJarvis, ({ body }) => {
        if ((body as { password: string }).password !== 'giusta') {
          throw new AppError('invalid_credentials', 'La password non è corretta');
        }
        overview = { ...overview, lockedAt: null };
        return undefined;
      });
  });

  it('stops everything at once, and takes the password to go back', async () => {
    await show(<Security />);
    await press('Blocca JARVIS');
    await screen.findByText('Bloccato adesso');
    expect(toasts()).toEqual(['JARVIS è bloccato. Fermate 2 attività']);

    await press('Sblocca');
    await write('Password', 'sbagliata');
    await press('Sblocca');
    await waitFor(() => expect(toasts()).toContain('La password non è corretta'));
    screen.getByText('Bloccato adesso');

    await press('Sblocca');
    await write('Password', 'giusta');
    await press('Sblocca');
    await screen.findByText('Blocco immediato');
    expect(toasts()).toContain('JARVIS è sbloccato');
  });

  it('is told where something is asked of JARVIS, with the way out', async () => {
    const { unmount } = await show(<LockNotice />);
    await waitFor(() => expect(server.received(API.getDashboard)).toHaveLength(1));
    expect(screen.queryByText(/JARVIS è bloccato/)).toBeNull();
    await unmount();

    overview = { ...SAFE, lockedAt: daysAgo(1) };
    queryClient.clear();
    await show(<LockNotice />);
    await screen.findByText('JARVIS è bloccato: parla e legge, ma non fa nient’altro.');
    await press('Sblocca');
    await write('Password', 'giusta');
    await press('Sblocca');
    await waitFor(() => expect(screen.queryByText(/JARVIS è bloccato:/)).toBeNull());
  });

  it('makes the app read again what it shows, wherever it was turned on', async () => {
    await show(<LockNotice />);
    await waitFor(() => expect(server.received(API.getDashboard)).toHaveLength(1));
    let say: (event: UserEvent) => void = () => undefined;
    jest.spyOn(api, 'stream').mockImplementation(async (_endpoint, onEvent, ...[, options]) => {
      say = onEvent as typeof say;
      await new Promise((resolve) => options?.signal?.addEventListener('abort', resolve));
    });
    const stop = followUserEvents();
    overview = { ...SAFE, lockedAt: daysAgo(0) };
    say({ type: 'lock.changed', lockedAt: overview.lockedAt });
    await screen.findByText(/^JARVIS è bloccato:/);
    stop();
  });

  it('inside a page asks only whether one is sure: there is no password to know', async () => {
    server
      .on(API.getCapabilities, { ...capabilities, ai: 'claude', standalone: true })
      .on(API.unlockJarvis, () => {
        overview = { ...overview, lockedAt: null };
        return undefined;
      });
    overview = { ...SAFE, lockedAt: daysAgo(1) };
    queryClient.clear();
    await readCapabilities();
    await show(<LockNotice />);
    await press('Sblocca');
    await screen.findByText('Potrà di nuovo usare gli strumenti che gli hai permesso.');
    expect(screen.queryByLabelText('Password')).toBeNull();
    await press('Annulla');
    expect(server.received(API.unlockJarvis)).toEqual([]);
    await press('Sblocca');
    await press('Sblocca');
    await waitFor(() =>
      expect(server.received(API.unlockJarvis)[0]?.body).toEqual({
        password: STANDALONE_ACCOUNT.password,
      }),
    );
  });
});

describe('the second factor', () => {
  const SETUP = {
    secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    link: 'otpauth://totp/JARVIS:anna%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    qr: ['101', '010', '101'],
  };
  const CODES = ['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'];
  const wrong = () => {
    throw new AppError('wrong_code', 'Il codice non è giusto');
  };
  const open = jest.spyOn(Linking, 'openURL');

  beforeEach(() => {
    overview = { ...SAFE, secondFactor: { enabledAt: null, recoveryCodes: 0 } };
    open.mockResolvedValue(undefined);
    server.on(API.beginSecondFactor, SETUP).on(API.confirmSecondFactor, ({ body }) => {
      if ((body as { code: string }).code !== '123456') wrong();
      overview = SAFE;
      return { recoveryCodes: CODES };
    });
  });
  const begin = async () => {
    await show(<SecondFactor />);
    await press('Attiva');
    await write('Password', 'giusta');
    await press('Attiva');
    await screen.findByText('1. Aggiungi JARVIS all’app dei codici');
    expect(server.received(API.beginSecondFactor)[0]?.body).toEqual({ password: 'giusta' });
  };

  it('is turned on with the app of the codes, which is on the same phone', async () => {
    await begin();
    screen.getByText(SETUP.secret);
    expect(screen.queryByRole('img')).toBeNull();
    await press('Apri l’app dei codici');
    expect(open).toHaveBeenCalledWith(SETUP.link);

    await write('Codice', '12 34');
    expect(screen.getByRole('button', { name: 'Attiva' })).toBeDisabled();
    await write('Codice', '654321');
    await press('Attiva');
    await screen.findByText('Il codice non è giusto');
    // Apps write it in two groups of three.
    await write('Codice', '123 456');
    await press('Attiva');

    // They are shown this once.
    await screen.findByText(CODES.join('\n'));
    expect(server.received(API.confirmSecondFactor).at(-1)?.body).toEqual({ code: '123456' });
    await press('Li ho conservati');
    await screen.findByText('Attivo');
    expect(screen.queryByText(CODES.join('\n'))).toBeNull();
  });

  it('on a computer is shown to the phone', async () => {
    mockHasMouse = true;
    await begin();
    screen.getByRole('img', { name: 'Inquadra questo codice con la fotocamera del telefono.' });
    screen.getByText(SETUP.secret);
    expect(screen.queryByRole('button', { name: 'Apri l’app dei codici' })).toBeNull();
  });

  it('says so if no app on the phone makes codes', async () => {
    open.mockRejectedValue(new Error('No application'));
    await begin();
    await press('Apri l’app dei codici');
    await waitFor(() =>
      expect(toasts()).toEqual([
        'Non si è aperta nessuna app. Copia la chiave e aggiungila a mano.',
      ]),
    );
  });

  it('takes both the password and a code to be changed or turned off', async () => {
    overview = { ...SAFE, secondFactor: { enabledAt: daysAgo(10), recoveryCodes: 4 } };
    server.on(API.renewRecoveryCodes, { recoveryCodes: CODES }).on(API.removeSecondFactor, () => {
      overview = { ...SAFE, secondFactor: { enabledAt: null, recoveryCodes: 0 } };
      return undefined;
    });
    await show(<SecondFactor />);
    await screen.findByText('Ne restano 4. Quelli di prima smettono di valere.');
    await press(/^Crea nuovi codici di recupero/);
    await write('Password', 'giusta');
    await press('Continua');
    await write('Codice', '123456');
    await press('Crea');
    await screen.findByText(CODES.join('\n'));
    const both = { password: 'giusta', code: '123456' };
    expect(server.received(API.renewRecoveryCodes)[0]?.body).toEqual(both);
    await press('Li ho conservati');

    // Without the second answer nothing is done.
    await press(/^Spegni il secondo fattore/);
    await write('Password', 'giusta');
    await press('Continua');
    await screen.findByText(/^Ora il codice/);
    await press('Annulla');
    expect(server.received(API.removeSecondFactor)).toEqual([]);

    await press(/^Spegni il secondo fattore/);
    await write('Password', 'giusta');
    await press('Continua');
    await write('Codice', '123456');
    await press('Spegni');
    await screen.findByText(/^Dopo la password serve anche un codice/);
    expect(server.received(API.removeSecondFactor)[0]?.body).toEqual(both);
    expect(toasts()).toEqual(['Secondo fattore spento']);
  });
});

describe('signing in with the second factor', () => {
  beforeEach(async () => {
    await endSession();
    server.on(API.login, ({ body }) => {
      const { code } = body as { code?: string };
      if (!code) throw new AppError('second_factor_required', 'Serve anche il codice');
      if (code !== '123456') throw new AppError('wrong_code', 'Il codice non è giusto');
      return session();
    });
    await show(<Login />);
    await write('Email', user.email);
    await write('Password', 'giusta');
    await press('Accedi');
    await screen.findByText('Codice di verifica');
  });

  it('asks for the code only after the right password', async () => {
    // It is not a mistake of who is signing in.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accedi' })).toBeDisabled();
    await write('Codice', '999999');
    await press('Accedi');
    await screen.findByText('Il codice non è giusto');
    expect(useSession.getState().user).toBeNull();
    await write('Codice', '123456');
    await press('Accedi');
    await waitFor(() => expect(useSession.getState().user).toEqual(user));
    expect(server.received(API.login).map(({ body }) => body.code)).toEqual([
      undefined,
      '999999',
      '123456',
    ]);
  });

  it('can go back to the password', async () => {
    await write('Codice', '999999');
    await press('Accedi');
    await screen.findByRole('alert');
    await press('Indietro');
    await screen.findByLabelText('Password');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(user.email);
  });
});
