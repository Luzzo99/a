import { API, type Memory } from '@jarvis/types';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { queryClient, useAction, useApi } from '@/services/query';
import { signIn } from './support';

const id = '5d1a3f9e-6c0b-4b3e-9a55-0000000000aa';
const memory: Memory = {
  id,
  kind: 'fact',
  content: 'Ho un gatto',
  importance: 0.5,
  pinned: false,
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
  await render(
    <QueryClientProvider client={queryClient}>
      <MemoryPage />
    </QueryClientProvider>,
  );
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
