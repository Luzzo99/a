import { API, type UpcomingReminder } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { PushStatus } from '@/components/push-status';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { system } from './fakes/notifications';
import { signIn } from './support';

jest.mock('expo-device', () => ({ isDevice: false }));

const reminder: UpcomingReminder = {
  kind: 'reminder',
  id: '5d1a3f9e-6c0b-4b3e-9a55-000000000001',
  title: 'Piante',
  message: 'Annaffia',
  at: new Date(Date.now() + 3_600_000).toISOString(),
  day: '2026-05-31',
};
const invitation = /I promemoria e gli avvisi degli impegni non suoneranno/;

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());
beforeEach(() => {
  queryClient.clear();
  system.reset();
  server.reset();
  server.on(API.listUpcomingReminders, { items: [reminder] });
});

const show = (forReminders: boolean) =>
  render(
    <QueryClientProvider client={queryClient}>
      <PushStatus forReminders={forReminders} />
    </QueryClientProvider>,
  );

it('says that the reminders would not ring, and has them ring after a yes', async () => {
  await show(true);
  await screen.findByText(invitation);
  await userEvent.press(screen.getByRole('button', { name: 'Attiva le notifiche' }));
  await waitFor(() => expect(screen.queryByText(invitation)).toBeNull());
  expect([...system.scheduled.values()].map(({ content }) => content.title)).toEqual(['Piante']);
});

it('sends to the settings of the phone who had said no', async () => {
  Object.assign(system, { canAskAgain: false });
  await show(true);
  await screen.findByText(/bloccate nelle impostazioni di questo dispositivo/);
  screen.getByRole('button', { name: 'Apri le impostazioni' });
});

it('is silent next to the reminders when they will ring', async () => {
  system.granted = true;
  const { rerender } = await show(true);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.queryByRole('button')).toBeNull();
  await rerender(
    <QueryClientProvider client={queryClient}>
      <PushStatus />
    </QueryClientProvider>,
  );
  await screen.findByText(/suona per promemoria e impegni anche con JARVIS chiuso/);
});
