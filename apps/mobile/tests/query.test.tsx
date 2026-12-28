import { API, NO_CITATIONS, type Memory, type Message } from '@jarvis/types';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { queryClient, refresh, useAction, useApi, usePages } from '@/services/query';
import { insertMessage } from '@/stores/chat';
import { settle, signIn } from './support';

const id = '5d1a3f9e-6c0b-4b3e-9a55-0000000000aa';
const memory: Memory = {
  id,
  kind: 'fact',
  content: 'Ho un gatto',
  importance: 0.5,
  pinned: false,
  corrections: 0,
  projectId: null,
  source: 'user',
  conversationId: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
const refreshes = [API.getMemory, API.listMemories];

/** A page that shows a memory next to the list where it comes from. */
function MemoryPage() {
  const { data } = useApi(API.getMemory, { params: { id } });
  const list = useApi(API.listMemories, { query: {} });
  const update = useAction(API.updateMemory, { refreshes });
  const remove = useAction(API.deleteMemory, { refreshes });
  return (
    <>
      <Text>{`${data?.content}, ${list.data?.total}`}</Text>
      <Pressable
        role="button"
        aria-label="Salva"
        onPress={() => update.mutate({ params: { id }, body: { pinned: true } })}
      />
      <Pressable
        role="button"
        aria-label="Elimina"
        onPress={() => remove.mutate({ params: { id } })}
      />
    </>
  );
}

const page = (content: ReactElement) =>
  render(<QueryClientProvider client={queryClient}>{content}</QueryClientProvider>);

beforeAll(() => signIn());
afterAll(() => queryClient.clear());
beforeEach(async () => {
  queryClient.clear();
  server.reset();
  server
    .on(API.getMemory, memory)
    .on(API.listMemories, { items: [memory], nextCursor: null, total: 1 })
    .on(API.updateMemory, memory)
    .on(API.deleteMemory, undefined);
  await page(<MemoryPage />);
  await screen.findByText('Ho un gatto, 1');
});

it('reads again what a change has made old', async () => {
  await userEvent.press(screen.getByRole('button', { name: 'Salva' }));
  await waitFor(() => expect(server.received(API.listMemories)).toHaveLength(2));
  expect(server.received(API.getMemory)).toHaveLength(2);
});

it('tries even when the device believes to be offline', async () => {
  onlineManager.setOnline(false);
  await userEvent.press(screen.getByRole('button', { name: 'Salva' }));
  await waitFor(() => expect(server.received(API.updateMemory)).toHaveLength(1));
  await waitFor(() => expect(server.received(API.listMemories)).toHaveLength(2));
  onlineManager.setOnline(true);
});

it('does not ask for what was just deleted, even if its page is still open', async () => {
  await userEvent.press(screen.getByRole('button', { name: 'Elimina' }));
  await waitFor(() => expect(server.received(API.listMemories)).toHaveLength(2));
  expect(server.received(API.getMemory)).toHaveLength(1);
  // Who comes back to it later does not find the old copy.
  expect(queryClient.getQueryState([API.getMemory.path, { params: { id } }])?.isInvalidated).toBe(
    true,
  );
});

describe('an answer that arrives while its conversation is being read', () => {
  const answer: Message = {
    id,
    conversationId: id,
    role: 'assistant',
    content: 'Ecco qua.',
    agentId: 'personal',
    runId: null,
    source: 'text',
    attachments: [],
    activities: [],
    correction: null,
    citations: NO_CITATIONS,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  function Messages() {
    const list = usePages(API.listMessages, { params: { id }, query: {} });
    return (
      <Text>{list.isPending ? '…' : `${list.items.map(({ content }) => content).join()}.`}</Text>
    );
  }
  let arrive: () => void;
  beforeEach(async () => {
    // What the server had when it was asked: nothing yet.
    server.on(API.listMessages, () => {
      return new Promise((resolve) => (arrive = () => resolve({ items: [], nextCursor: null })));
    });
    await page(<Messages />);
    await waitFor(() => expect(server.received(API.listMessages)).toHaveLength(1));
  });
  const shown = 'Ecco qua..';

  it('is in the list the first time', async () => {
    await act(() => insertMessage(answer));
    expect(screen.getByText('…')).toBeOnTheScreen();
    await act(() => arrive());
    expect(await screen.findByText(shown)).toBeOnTheScreen();
  });

  it('is read once more when it was stored after the list was asked for', async () => {
    await act(() => refresh(API.listMessages));
    server.on(API.listMessages, { items: [answer], nextCursor: null });
    expect(server.received(API.listMessages)).toHaveLength(1);
    await act(() => arrive());
    expect(await screen.findByText(shown)).toBeOnTheScreen();
    expect(server.received(API.listMessages)).toHaveLength(2);
  });

  it('stays in the list when it is read again', async () => {
    await act(() => arrive());
    await screen.findByText('.');
    await act(() => refresh(API.listMessages));
    await waitFor(() => expect(server.received(API.listMessages)).toHaveLength(2));
    await act(() => insertMessage(answer));
    expect(await screen.findByText(shown)).toBeOnTheScreen();
    await act(async () => {
      arrive();
      await settle();
    });
    expect(screen.getByText(shown)).toBeOnTheScreen();
    expect(server.received(API.listMessages)).toHaveLength(2);
  });
});
