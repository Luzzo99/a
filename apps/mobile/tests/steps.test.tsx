import { API, type AgentInfo, type ToolActivity } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Steps } from '@/components/steps';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { signIn } from './support';

const agent = (id: string, name: string): AgentInfo => ({
  id,
  name,
  description: '',
  icon: '',
  builtin: true,
  tools: [],
  instructions: null,
});
const step = (callId: string, values: Partial<ToolActivity> = {}): ToolActivity => ({
  callId,
  tool: 'web_search',
  title: 'Ricerca web',
  summary: `Passaggio ${callId}`,
  status: 'completed',
  kind: 'search',
  ...values,
});
const asked = (callId: string, agentId: string, values: Partial<ToolActivity> = {}) =>
  step(callId, { tool: 'agent_ask', kind: 'delegate', agentId, ...values });
const show = async (items: ToolActivity[], live = false) => {
  await render(
    <QueryClientProvider client={queryClient}>
      <Steps items={items} live={live} />
    </QueryClientProvider>,
  );
};

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  queryClient.clear();
  server.on(API.listAgents, () => ({
    items: [agent('research', 'Research'), agent('data', 'Data Analysis')],
  }));
});
afterAll(() => queryClient.clear());

it.each<[string, ToolActivity[]]>([
  ['Ricerca', [step('a')]],
  ['Ricerca · 2 passaggi', [step('a'), step('b', { kind: 'read' })]],
  ['Comando', [step('a', { kind: 'action' })]],
  ['Lavoro in più passaggi · 2 passaggi', [step('a'), step('b', { kind: 'action' })]],
  // Answers stored before each step said what it was for.
  ['1 passaggio', [step('a', { kind: undefined })]],
])('says how the request was understood: %s', async (summary, items) => {
  await show(items);
  const button = screen.getByRole('button', { name: summary });
  expect(screen.queryByText('Passaggio a')).toBeNull();
  await act(() => fireEvent.press(button));
  expect(screen.getByText('Passaggio a')).toBeTruthy();
});

it('shows nothing when nothing was needed', async () => {
  await show([]);
  expect(screen.toJSON()).toBeNull();
});

const work = [
  step('a', { kind: 'read' }),
  asked('b', 'research', { status: 'running' }),
  step('b/1', { agentId: 'research' }),
  step('b/2', { agentId: 'research', status: 'running' }),
  asked('c', 'data'),
  step('c/1', { agentId: 'data', kind: 'read' }),
];

it('names the agents that took part, with the steps of each one', async () => {
  await show(work);
  const summary = 'Lavoro in più passaggi · Research · Data Analysis · 6 passaggi';
  await act(async () => fireEvent.press(await screen.findByRole('button', { name: summary })));
  const texts = screen.getAllByText(/^Passaggio/).map(({ props }) => props.children as string);
  expect(texts).toEqual(['a', 'b', 'b/1', 'b/2', 'c', 'c/1'].map((id) => `Passaggio ${id}`));
});

it('while an agent works shows only what it is doing now, and nothing when it is done', async () => {
  await show(work, true);
  await screen.findByText('Lavoro in più passaggi · Research · Data Analysis');
  const texts = screen.getAllByText(/^Passaggio/).map(({ props }) => props.children as string);
  expect(texts).toEqual(['a', 'b', 'b/2', 'c'].map((id) => `Passaggio ${id}`));
});
