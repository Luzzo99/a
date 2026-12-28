import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type Activity, type Approval, type Dashboard } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { PastActivity, RunningActivity, StopAll } from '@/components/activity';
import { Text } from '@/components/text';
import { useJarvisState } from '@/hooks/use-jarvis-state';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { useFeedback } from '@/stores/feedback';
import { signIn } from './support';

const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));

const ID = '5d1a3f9e-6c0b-4b3e-9a55-000000000001';
const CONVERSATION = '5d1a3f9e-6c0b-4b3e-9a55-0000000000bb';
const activity = (values: Partial<Activity>): Activity => ({
  intent: null,
  id: ID,
  kind: 'answer',
  title: 'Che tempo fa a Lisbona?',
  detail: 'Cerco sul web',
  agentId: 'personal',
  status: 'working',
  progress: null,
  conversationId: CONVERSATION,
  goalId: null,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  ...values,
});
const show = (page: ReactElement) =>
  render(<QueryClientProvider client={queryClient}>{page}</QueryClientProvider>);
const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })));

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  queryClient.clear();
  mockRouter.push.mockClear();
  useFeedback.setState({ toasts: [] });
  server.on(API.getSettings, DEFAULT_SETTINGS);
});
afterAll(() => queryClient.clear());

it.each([
  ['answer', API.cancelRun, `/chat/${CONVERSATION}`],
  ['goal', API.cancelGoal, `/goals/${ID}`],
  ['computer', API.stopComputerTask, `/computers/tasks/${ID}`],
] as const)('stops and opens what is being done: %s', async (kind, endpoint, page) => {
  server.on(endpoint, () => undefined as never);
  await show(<RunningActivity activity={activity({ kind })} />);
  expect(screen.getByText('Cerco sul web')).toBeTruthy();
  await act(() => fireEvent.press(screen.getByText('Che tempo fa a Lisbona?')));
  const [{ pathname, params }] = mockRouter.push.mock.calls[0] as [
    { pathname: string; params: { id: string } },
  ];
  expect(pathname.replace('[id]', params.id)).toBe(page);
  await press('Ferma: Che tempo fa a Lisbona?');
  await waitFor(() => expect(server.received(endpoint)).toMatchObject([{ params: { id: ID } }]));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
});

it('stops everything with one touch, and says how much it was', async () => {
  let stopped = 3;
  server.on(API.stopActivities, () => ({ stopped }));
  await show(<StopAll />);
  const said = () => useFeedback.getState().toasts.at(-1)?.text;
  await press('Ferma tutto');
  await waitFor(() => expect(said()).toBe('Fermate 3 attività'));
  stopped = 0;
  await press('Ferma tutto');
  await waitFor(() => expect(said()).toBe('Niente in corso'));
});

it('tells what was done and how it ended', async () => {
  const past = { finishedAt: new Date().toISOString(), detail: null };
  await show(
    <>
      <PastActivity activity={activity({ ...past, kind: 'action', status: 'done' })} last={false} />
      <PastActivity
        activity={activity({ ...past, id: CONVERSATION, status: 'partial', kind: 'goal' })}
        last
      />
    </>,
  );
  expect(screen.getByText('Fatto · adesso')).toBeTruthy();
  expect(screen.getByText('Obiettivo · Fatto in parte · adesso')).toBeTruthy();
});

describe('the state of JARVIS', () => {
  function State({ busy }: { busy?: boolean }) {
    const { mood, text } = useJarvisState(busy);
    return <Text>{`${mood}: ${text}`}</Text>;
  }
  const arrives = (values: Partial<Dashboard>) =>
    queryClient.setQueryData([API.getDashboard.path], {
      approvals: [],
      activities: [],
      ...values,
    });

  it.each([
    [{}, false, 'idle: Pronto'],
    [{}, true, 'thinking: Un momento…'],
    [{ activities: [activity({})] }, false, 'thinking: Sto lavorando per lei'],
    [
      { activities: [activity({}), activity({ kind: 'goal' })] },
      false,
      'thinking: Sto lavorando a 2 cose',
    ],
    // It waits for the person even while something else goes on.
    [
      { approvals: [{} as Approval], activities: [activity({}), activity({ status: 'waiting' })] },
      false,
      'asking: Aspetto una sua conferma',
    ],
  ])('follows what is going on: %#', async (values, busy, expected) => {
    arrives(values);
    await show(<State busy={busy} />);
    expect(screen.getByText(expected)).toBeTruthy();
  });

  it('is told with the tu to who prefers it', async () => {
    server.on(API.getSettings, {
      ...DEFAULT_SETTINGS,
      personality: { ...DEFAULT_SETTINGS.personality, formal: false },
    });
    await show(<State />);
    await act(() => arrives({ activities: [activity({})] }));
    await screen.findByText('thinking: Sto lavorando per te');
    await act(() => arrives({ approvals: [{} as Approval, {} as Approval] }));
    await screen.findByText('asking: Aspetto 2 tue conferme');
  });

  it('says when the server does not answer', async () => {
    server.on(API.getDashboard, () => {
      throw new AppError('forbidden', 'Il server non risponde');
    });
    await show(<State />);
    await screen.findByText('off: Non riesco a collegarmi');
  });
});
