import { describe, expect, it } from 'vitest';
import { fitContext, type ModelMessage, type ProviderState } from '../src';

describe('fitContext', () => {
  const result = (id: number): ModelMessage => ({
    role: 'tool',
    toolCallId: String(id),
    toolName: 't',
    content: 'x'.repeat(3_500),
  });

  it('removes only the oldest tool results', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: 'domanda' },
      ...[1, 2, 3, 4, 5, 6].map(result),
    ];
    const fitted = fitContext(messages, 5_000);
    expect(fitted).toHaveLength(messages.length);
    expect(fitted[0]).toEqual(messages[0]);
    expect(fitted[1]?.content).toContain('rimosso');
    expect(fitted.slice(-4)).toEqual(messages.slice(-4));
    expect(messages[1]?.content).toHaveLength(3_500);
  });

  it('takes the photos into account, whatever the length of their address', () => {
    const photos: ModelMessage = {
      role: 'user',
      content: Array.from({ length: 3 }, () => ({ type: 'image', url: 'image:1' })),
    };
    const messages = [photos, ...[1, 2, 3, 4, 5].map(result)];
    expect(fitContext(messages, 9_000)[1]?.content).toContain('rimosso');
    expect(fitContext(messages, 10_000)).toEqual(messages);
  });

  it('counts what a call says, also when the provider keeps something of its own', () => {
    const call = (providerState?: ProviderState): ModelMessage => ({
      role: 'assistant',
      content: '',
      toolCalls: [{ id: '1', name: 't', arguments: 'x'.repeat(7_000) }],
      ...(providerState ? { providerState } : {}),
    });
    for (const state of [undefined, { provider: 'p', items: [{ session: '1' }] }]) {
      const messages = [call(state), ...[1, 2, 3, 4, 5].map(result)];
      expect(fitContext(messages, 6_500)[1]?.content).toContain('rimosso');
      expect(fitContext(messages, 7_500)).toEqual(messages);
    }
  });

  it('does not touch a context within the budget', () => {
    expect(fitContext([result(1)], 5_000)).toEqual([result(1)]);
  });
});
