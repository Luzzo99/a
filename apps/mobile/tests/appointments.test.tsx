import { API, type Appointment } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import AppointmentPage from '../app/appointments/[id]';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { hoursOf, instantsOf, isBackwards, moveStart, newHours } from '@/services/appointments';
import { queryClient } from '@/services/query';
import { endSession } from '@/services/session';
import { useFeedback } from '@/stores/feedback';
import { system } from './fakes/notifications';
import { signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => mockParams,
}));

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
        <AppointmentPage />
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));
const pick = async (name: string) => fireEvent.press(await screen.findByRole('radio', { name }));

const turnOn = async (name: string) =>
  fireEvent(await screen.findByLabelText(name), 'valueChange', true);

const ROME = 'Europe/Rome';
const ID = '5d1a3f9e-6c0b-4b3e-9a55-000000000001';
const appointment = (values: Partial<Appointment> = {}): Appointment => ({
  id: ID,
  title: 'Palestra',
  notes: '',
  location: 'Via Roma 1',
  startsAt: '2026-06-12T16:00:00.000Z',
  endsAt: '2026-06-12T17:30:00.000Z',
  allDay: false,
  timezone: ROME,
  repeat: null,
  repeatUntil: null,
  skipped: [],
  noticeMinutes: 30,
  createdAt: '2026-06-01T10:00:00.000Z',
  ...values,
});

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('appointments', 600_000);
});
beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  system.reset();
  system.granted = true;
  server.reset();
  server
    .on(API.createAppointment, () => appointment())
    .on(API.updateAppointment, () => appointment())
    .on(API.deleteAppointment)
    .on(API.listUpcomingReminders, { items: [] });
});
// The phone would prepare its reminders a moment later, when the test is no longer there.
afterAll(async () => {
  await endSession();
  queryClient.clear();
});

describe('the hours of an appointment', () => {
  const now = Date.parse('2026-06-12T14:20:00Z');

  it('are proposed from the next full hour, or in the morning of another day', () => {
    expect(newHours(undefined, ROME, now)).toMatchObject({
      start: '2026-06-12T17:00',
      end: '2026-06-12T18:00',
    });
    expect(newHours('2026-06-12', ROME, now).start).toBe('2026-06-12T17:00');
    expect(newHours('2026-06-20', ROME, now)).toMatchObject({
      start: '2026-06-20T09:00',
      end: '2026-06-20T10:00',
    });
    expect(newHours(undefined, ROME, Date.parse('2026-06-12T21:30:00Z'))).toMatchObject({
      start: '2026-06-13T00:00',
      end: '2026-06-13T01:00',
    });
  });

  it('are read on the clock of the user, and the days on the one of the appointment', () => {
    expect(hoursOf(appointment(), 'America/New_York')).toEqual({
      allDay: false,
      start: '2026-06-12T12:00',
      end: '2026-06-12T13:30',
    });
    const holidays = appointment({
      allDay: true,
      startsAt: '2026-06-11T22:00:00.000Z',
      endsAt: '2026-06-14T22:00:00.000Z',
    });
    expect(hoursOf(holidays, 'America/New_York')).toEqual({
      allDay: true,
      start: '2026-06-12T09:00',
      end: '2026-06-14T10:00',
    });
  });

  it('keep their length when the start moves', () => {
    const night = { allDay: false, start: '2026-06-12T22:00', end: '2026-06-13T01:30' };
    expect(moveStart(night, '2026-12-31T23:00').end).toBe('2027-01-01T02:30');
    expect(moveStart(night, '2026-06-12T08:05').end).toBe('2026-06-12T11:35');
  });

  it('go to the server as moments, with the last day included', () => {
    const hours = { start: '2026-10-24T09:00', end: '2026-10-25T10:00' };
    expect(instantsOf({ ...hours, allDay: false }, ROME)).toEqual({
      allDay: false,
      startsAt: '2026-10-24T07:00:00.000Z',
      // The clocks went back during the night.
      endsAt: '2026-10-25T09:00:00.000Z',
    });
    expect(instantsOf({ ...hours, allDay: true }, ROME)).toEqual({
      allDay: true,
      startsAt: '2026-10-23T22:00:00.000Z',
      endsAt: '2026-10-25T23:00:00.000Z',
    });
  });

  it.each([
    [false, '2026-06-12T10:00', '2026-06-12T10:00', true],
    [false, '2026-06-12T10:00', '2026-06-12T10:05', false],
    [true, '2026-06-12T10:00', '2026-06-12T09:00', false],
    [true, '2026-06-12T10:00', '2026-06-11T23:00', true],
  ])('whole day %s, from %s to %s: backwards %s', (allDay, start, end, backwards) => {
    expect(isBackwards({ allDay, start, end })).toBe(backwards);
  });
});

describe('the page of an appointment', () => {
  it('adds one on the day it was opened from', async () => {
    mockParams = { id: 'new', day: '2030-06-20' };
    await show();
    expect(await screen.findByRole('button', { name: 'Aggiungi' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Cosa'), 'Dentista');
    await press('Inizio, Ora +');
    await press('Aggiungi');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.createAppointment)).toMatchObject([
      {
        body: {
          title: 'Dentista',
          location: '',
          notes: '',
          allDay: false,
          startsAt: '2030-06-20T08:00:00.000Z',
          endsAt: '2030-06-20T09:00:00.000Z',
          repeat: null,
          repeatUntil: null,
          noticeMinutes: 30,
        },
      },
    ]);
    expect(useFeedback.getState().toasts).toMatchObject([{ text: 'Aggiunto: venerdì 12 giugno' }]);
  });

  it('a whole day is announced in the morning, and may repeat until a day', async () => {
    mockParams = { id: 'new', day: '2030-06-20' };
    const day = { startsAt: '2030-06-19T22:00:00.000Z', endsAt: '2030-06-20T22:00:00.000Z' };
    server.on(API.createAppointment, () => appointment({ allDay: true, ...day }));
    await show();
    await fireEvent.changeText(await screen.findByLabelText('Cosa'), 'Compleanno');
    await turnOn('Tutto il giorno');
    expect(screen.queryByRole('button', { name: 'Inizio, Ora +' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Quel giorno alle 08:00' })).toBeChecked();
    await pick('Ogni anno');
    await turnOn('Fino a una data');
    await press('Aggiungi');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.createAppointment)[0]?.body).toMatchObject({
      ...day,
      allDay: true,
      repeat: 'yearly',
      repeatUntil: '2030-06-20',
      noticeMinutes: -480,
    });
    // At midnight in Rome it is still the day before in Greenwich.
    expect(useFeedback.getState().toasts).toMatchObject([{ text: 'Aggiunto: giovedì 20 giugno' }]);
  });

  it('refuses an end that comes before the start', async () => {
    mockParams = { id: 'new', day: '2030-06-20' };
    await show();
    await fireEvent.changeText(await screen.findByLabelText('Cosa'), 'Dentista');
    await press('Fine, Ora −');
    await screen.findByText('La fine deve venire dopo l’inizio.');
    expect(screen.getByRole('button', { name: 'Aggiungi' })).toBeDisabled();
  });

  it('sends the hours only when they change: the appointment keeps its own clock', async () => {
    server.on(API.getAppointment, () => appointment());
    mockParams = { id: ID };
    await show();
    await fireEvent.changeText(await screen.findByDisplayValue('Palestra'), 'Piscina');
    await press('Salva');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    const [first] = server.received(API.updateAppointment);
    expect(first).toMatchObject({ params: { id: ID }, query: {}, body: { title: 'Piscina' } });
    expect(first?.body).not.toHaveProperty('startsAt');

    await press('Inizio, Ora +');
    await press('Salva');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(2));
    expect(server.received(API.updateAppointment)[1]?.body).toMatchObject({
      startsAt: '2026-06-12T17:00:00.000Z',
      endsAt: '2026-06-12T18:30:00.000Z',
    });
  });

  describe('that repeats', () => {
    beforeEach(() => {
      mockParams = { id: ID, day: '2026-06-19' };
      server.on(API.getAppointment, () =>
        appointment({
          repeat: 'weekly',
          startsAt: '2026-06-19T16:00:00.000Z',
          endsAt: '2026-06-19T17:30:00.000Z',
        }),
      );
    });

    it('changes only the one of that day, or all of them', async () => {
      await show();
      await screen.findByDisplayValue('Palestra');
      expect(server.received(API.getAppointment)[0]?.query).toEqual({ day: '2026-06-19' });
      await press('Salva');
      await press('Solo quello di 19 giu');
      await waitFor(() => expect(server.received(API.updateAppointment)).toHaveLength(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      await press('Salva');
      await press('Tutti');
      await waitFor(() => expect(server.received(API.updateAppointment)).toHaveLength(2));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(server.received(API.updateAppointment).map(({ query }) => query)).toEqual([
        { day: '2026-06-19', scope: 'one' },
        { day: '2026-06-19', scope: 'all' },
      ]);
    });

    it('a new rule is for all of them, without asking', async () => {
      await show();
      await pick('Ogni mese');
      await press('Salva');
      await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
      expect(server.received(API.updateAppointment)).toMatchObject([
        { query: { scope: 'all' }, body: { repeat: 'monthly' } },
      ]);
    });

    it.each([
      ['Solo quello di 19 giu', { day: '2026-06-19' }],
      ['Tutti', {}],
    ])('is deleted: %s', async (choice, query) => {
      await show();
      await press('Elimina impegno');
      expect(server.received(API.deleteAppointment)).toEqual([]);
      await press(choice);
      await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
      expect(server.received(API.deleteAppointment)).toMatchObject([{ params: { id: ID }, query }]);
      expect(server.received(API.deleteAppointment)[0]?.query).toEqual(query);
    });
  });

  it('asks before deleting one that happens once', async () => {
    server.on(API.getAppointment, () => appointment());
    mockParams = { id: ID };
    await show();
    await press('Elimina impegno');
    expect(server.received(API.deleteAppointment)).toEqual([]);
    await press('Elimina');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.deleteAppointment)[0]?.query).toEqual({});
  });
});
