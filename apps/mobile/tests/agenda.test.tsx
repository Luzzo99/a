import { API, type AgendaItem } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type * as React from 'react';
import { Platform } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import Agenda from '../app/agenda/index';
import { Widget } from '@/components/widgets';
import { i18n } from '@/i18n';
import { withPhone, type Day } from '@/services/agenda';
import { readCapabilities } from '@/services/capabilities';
import type { PhoneEvent } from '@/services/phone-calendar';
import { queryClient } from '@/services/query';
import { speak } from '@/services/speech';
import { phone } from './fakes/phone-data';
import { capabilities, signIn } from './support';

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  setParams: jest.fn(),
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  Link: () => null,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
const mockStart = jest.fn(async (_text: string) => undefined);
jest.mock('@/services/conversations', () => ({
  startConversation: (text: string) => mockStart(text),
}));
jest.mock('@/services/speech', () => ({
  speak: jest.fn(async () => undefined),
  stopSpeaking: jest.fn(),
  useSpeech: () => false,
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
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    </SafeAreaProvider>,
  );

const id = (last: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(last).padStart(12, '0')}`;
/** The hours are those of Rome, in summer. */
const item = (values: Partial<AgendaItem> & { startsAt: string }): AgendaItem => ({
  kind: 'appointment',
  id: id(1),
  day: values.startsAt.slice(0, 10),
  title: 'Dentista',
  notes: '',
  location: '',
  endsAt: null,
  allDay: false,
  repeats: false,
  often: false,
  priority: null,
  link: null,
  overlaps: false,
  ...values,
});
/** Friday 12 June 2026, 16:20. */
const NOW = new Date('2026-06-12T14:20:00Z');
const TODAY = '2026-06-12';
const DAY: AgendaItem[] = [
  item({
    id: id(2),
    title: 'Ferie di Marta',
    allDay: true,
    startsAt: '2026-06-11T22:00:00Z',
    endsAt: '2026-06-12T22:00:00Z',
  }),
  item({
    id: id(3),
    title: 'Riunione',
    startsAt: '2026-06-12T07:00:00Z',
    endsAt: '2026-06-12T08:00:00Z',
  }),
  item({
    id: id(4),
    title: 'Dentista',
    location: 'Via Roma 1',
    startsAt: '2026-06-12T14:00:00Z',
    endsAt: '2026-06-12T15:00:00Z',
    repeats: true,
    overlaps: true,
  }),
  item({
    id: id(5),
    kind: 'todo',
    title: 'Pagare la bolletta',
    priority: 'high',
    startsAt: '2026-06-12T16:00:00Z',
  }),
  item({
    id: id(6),
    kind: 'reminder',
    title: 'Medicina',
    notes: 'Prendi la pastiglia blu',
    startsAt: '2026-06-12T18:00:00Z',
    repeats: true,
  }),
];
let days: Record<string, AgendaItem[]>;
const answer = (values: object = {}) =>
  server.on(API.getAgenda, ({ query }) => ({
    days: Array.from({ length: Number(query.days) }, (_, index) => {
      const date = new Date(Date.parse(`${query.from}T00:00:00Z`) + index * 86_400_000)
        .toISOString()
        .slice(0, 10);
      return { date, items: days[date] ?? [] };
    }),
    late: [],
    missing: [],
    ...values,
  }));

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('agenda', 600_000);
});
beforeEach(async () => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
  queryClient.clear();
  phone.reset();
  mockParams = {};
  days = { [TODAY]: DAY };
  server.reset();
  answer()
    .on(API.getCapabilities, capabilities)
    .on(API.listIntegrations, { items: [] })
    .on(API.listAutomations, { items: [] })
    .on(API.getBriefing, {
      date: TODAY,
      title: 'Oggi',
      short: '2 impegni',
      text: 'Oggi hai due impegni.',
    });
  await readCapabilities();
});
afterEach(() => jest.useRealTimers());
afterAll(() => queryClient.clear());

describe('the agenda', () => {
  it('shows the day along its hours, and what is going on now', async () => {
    await show(<Agenda />);
    await screen.findByText('Oggi, venerdì 12 giugno');
    expect(server.received(API.getAgenda)[0]?.query).toEqual({ from: '2026-06-08', days: '7' });
    const texts = screen
      .getAllByText(/^(Ferie di Marta|Riunione|Dentista|In corso|Pagare la bolletta|Medicina)$/)
      .map((node) => String(node.props.children));
    expect(texts).toEqual([
      'Ferie di Marta',
      'Riunione',
      'Dentista',
      'In corso',
      'Pagare la bolletta',
      'Medicina',
    ]);
    screen.getByRole('img', { name: 'Adesso, 16:20' });
    screen.getByText('Via Roma 1 · Si ripete');
    screen.getByText('Si sovrappone a un altro impegno');
    screen.getByText('Prendi la pastiglia blu · Promemoria · Si ripete');
    expect(
      screen.getByRole('radio', { name: 'venerdì 12 giugno, 5 cose in agenda' }),
    ).toBeChecked();
    screen.getByRole('radio', { name: 'sabato 13 giugno, niente in agenda' });
  });

  it('opens each thing where it can be changed', async () => {
    await show(<Agenda />);
    await screen.findByText('Riunione');
    for (const title of ['Riunione', 'Dentista', 'Medicina', 'Pagare la bolletta']) {
      await fireEvent.press(screen.getByText(title));
    }
    expect(mockRouter.push.mock.calls.flat()).toEqual([
      { pathname: '/appointments/[id]', params: { id: id(3) } },
      // Of something that repeats it opens the one of that day.
      { pathname: '/appointments/[id]', params: { id: id(4), day: TODAY } },
      { pathname: '/automations/[id]', params: { id: id(6) } },
      { pathname: '/todos/[id]', params: { id: id(5) } },
    ]);
  });

  it('completes a thing to do', async () => {
    server.on(API.updateTodo, () => ({}) as never);
    await show(<Agenda />);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Pagare la bolletta' }));
    await waitFor(() =>
      expect(server.received(API.updateTodo)).toMatchObject([
        { params: { id: id(5) }, body: { completed: true } },
      ]),
    );
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  });

  it('goes from a week to another, and to a day chosen from the month', async () => {
    await show(<Agenda />);
    await screen.findByText('Riunione');
    await fireEvent.press(screen.getByRole('button', { name: 'Settimana successiva' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Settimana precedente' }));
    await fireEvent.press(screen.getByRole('radio', { name: /^sabato 13/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Scegli un giorno' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'martedì 30 giugno 2026' }));
    expect(mockRouter.setParams.mock.calls.flat().map(({ day }) => day)).toEqual([
      '2026-06-19',
      '2026-06-05',
      '2026-06-13',
      '2026-06-30',
    ]);
  });

  it('shows another day without the hour of now, and offers to plan it', async () => {
    mockParams = { day: '2026-06-16' };
    days = { '2026-06-16': [item({ title: 'Treno', startsAt: '2026-06-16T06:00:00Z' })] };
    await show(<Agenda />);
    await screen.findByText('Martedì 16 giugno');
    screen.getByText('Treno');
    expect(screen.queryByRole('img', { name: /^Adesso/ })).toBeNull();
    // The summary is about today.
    expect(screen.queryByRole('button', { name: 'Ascolta' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Organizza' }));
    expect(mockStart).toHaveBeenCalledWith('Organizzami la giornata di martedì 16 giugno.');
    await fireEvent.press(screen.getByRole('button', { name: 'Oggi' }));
    expect(mockRouter.setParams).toHaveBeenLastCalledWith({ day: TODAY });
  });

  it.each(['2026-02-31', '16 giugno', '99999-01-01'])(
    'an address with the day %s opens today',
    async (day) => {
      mockParams = { day };
      await show(<Agenda />);
      await screen.findByText('Oggi, venerdì 12 giugno');
    },
  );

  it('an empty day says how to fill it', async () => {
    days = {};
    await show(<Agenda />);
    await screen.findByText('Niente in agenda');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Nuovo impegno' }).at(-1)!);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/appointments/[id]',
      params: { id: 'new', day: TODAY },
    });
  });

  it('reads the day aloud, and has JARVIS put it in order', async () => {
    await show(<Agenda />);
    const listen = await screen.findByRole('button', { name: 'Ascolta' });
    await waitFor(() => expect(listen).toBeEnabled());
    await userEvent.press(listen);
    expect(speak).toHaveBeenCalledWith('day', 'Oggi hai due impegni.', {
      serverVoice: false,
      speed: 1,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Organizza' }));
    expect(mockStart).toHaveBeenCalledWith('Organizzami la giornata.');
  });

  it('shows what is late, says who did not answer, and offers the summary of every morning', async () => {
    const todo = {
      id: id(9),
      title: 'Chiamare Anna',
      notes: '',
      priority: 'normal' as const,
      dueAt: '2026-06-10T10:00:00.000Z',
      completedAt: null,
      projectId: null,
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-01T10:00:00.000Z',
    };
    answer({ late: [todo], missing: ['google'] });
    await show(<Agenda />);
    await screen.findByRole('checkbox', { name: 'Chiamare Anna' });
    screen.getByText(/Google Calendar non risponde/);
    await fireEvent.press(await screen.findByText('Riepilogo ogni mattina'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/automations/[id]',
      params: { id: 'new', kind: 'briefing' },
    });
  });

  it('adds the calendar of the phone, once the user has allowed it', async () => {
    phone.addCalendar('Famiglia');
    phone.events.push({
      title: 'Cena da Luca',
      startDate: new Date('2026-06-12T18:30:00Z'),
      endDate: new Date('2026-06-12T20:30:00Z'),
      calendarId: 'id of Famiglia',
    });
    const device = (granted: boolean) =>
      server.on(API.listIntegrations, {
        items: [
          {
            provider: 'device',
            name: 'Questo telefono',
            description: '',
            authType: 'device',
            status: 'connected',
            accountLabel: null,
            lastError: null,
            connectedAt: null,
            permissions: [
              {
                scope: 'device.calendar:read',
                title: 'Calendario',
                description: '',
                granted,
                grantedAt: null,
              },
            ],
          },
        ],
      });
    device(false);
    const first = await show(<Agenda />);
    await screen.findByText('Riunione');
    expect(screen.queryByText('Cena da Luca')).toBeNull();
    await first.unmount();
    queryClient.clear();

    device(true);
    await show(<Agenda />);
    await screen.findByText('Cena da Luca');
    screen.getByText('Calendario del telefono');
    screen.getByRole('radio', { name: 'venerdì 12 giugno, 6 cose in agenda' });
  });
});

describe('the events of the phone among the others', () => {
  const event = (values: Partial<PhoneEvent>): PhoneEvent => ({
    title: 'Cena',
    start: '2026-06-12T18:30:00.000Z',
    end: '2026-06-12T20:30:00.000Z',
    allDay: false,
    location: '',
    calendar: 'Famiglia',
    ...values,
  });
  const week: Day[] = ['2026-06-12', '2026-06-13', '2026-06-14'].map((date) => ({
    date,
    items: date === TODAY ? DAY : [],
  }));
  const titles = (found: Day[]) => found.map(({ items }) => items.map(({ title }) => title));

  it('take their place by the hour, on every day they touch', () => {
    const night = event({ title: 'Festa', end: '2026-06-13T01:00:00.000Z' });
    // It ends when the third day begins, and does not touch it.
    const stay = event({
      title: 'Ospiti',
      start: '2026-06-13T08:00:00Z',
      end: '2026-06-13T22:00:00Z',
    });
    expect(titles(withPhone(week, [night, stay]))).toEqual([
      ['Ferie di Marta', 'Riunione', 'Dentista', 'Pagare la bolletta', 'Medicina', 'Festa'],
      ['Festa', 'Ospiti'],
      [],
    ]);
  });

  it('are not there twice when they come from a linked calendar too', () => {
    const same = event({ title: 'Dentista', start: '2026-06-12T14:00:00.000Z' });
    expect(
      titles(withPhone(week, [same]))[0]?.filter((title) => title === 'Dentista'),
    ).toHaveLength(1);
  });

  it('a whole day is the day of its calendar, however the phone keeps it', () => {
    const android = Platform.OS === 'android';
    const birthday = event({
      title: 'Compleanno di Luca',
      allDay: true,
      start: android ? '2026-06-13T00:00:00.000Z' : '2026-06-12T22:00:00.000Z',
      end: android ? '2026-06-14T00:00:00.000Z' : '2026-06-13T22:00:00.000Z',
    });
    expect(
      titles(withPhone(week, [birthday])).map((found) => found.includes(birthday.title)),
    ).toEqual([false, true, false]);
  });
});

describe('the panel on the Home', () => {
  const panel = () => show(<Widget id="agenda" data={{} as never} />);

  it('shows what is still to come today', async () => {
    await panel();
    await screen.findByText('Medicina');
    expect(server.received(API.getAgenda)[0]?.query).toEqual({ from: TODAY, days: '2' });
    expect(screen.queryByText('Riunione')).toBeNull();
    screen.getByText('Dentista');
  });

  it('shows tomorrow when today has nothing left', async () => {
    days = {
      [TODAY]: DAY.slice(1, 2),
      '2026-06-13': Array.from({ length: 7 }, (_, index) =>
        item({ id: id(20 + index), title: `Cosa ${index}`, startsAt: '2026-06-13T10:00:00Z' }),
      ),
    };
    await panel();
    await screen.findByText('Per oggi è tutto. Domani:');
    expect(screen.queryByText('Riunione')).toBeNull();
    screen.getByText('Cosa 4');
    expect(screen.queryByText('Cosa 5')).toBeNull();
    screen.getByText('E altre 2 cose');
  });

  it('says when there is nothing at all', async () => {
    days = {};
    await panel();
    await screen.findByText('Niente in agenda, né oggi né domani');
  });
});
