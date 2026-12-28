import { describe, expect, it } from 'vitest';
import type { FromServer } from '../src/messages';
import { ClaudeBridge, failureOf } from '../src/server/claude-bridge';

const question = (content: string) => ({
  turns: [{ role: 'user' as const, content }],
  photos: [],
  tier: 'default' as const,
  webSearch: false,
});
const answer = (text: string) => ({ text, truncated: false, sources: [] });

function bridge() {
  const sent: FromServer[] = [];
  const link = new ClaudeBridge((message) => sent.push(message));
  const asked = () => sent.flatMap((message) => (message.type === 'claude.call' ? [message] : []));
  return { link, sent, asked };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

describe('the questions for Claude', () => {
  it('are made by the page, two at a time', async () => {
    const { link, asked } = bridge();
    const texts: string[] = [];
    const answers = ['a', 'b', 'c'].map((name) =>
      link.ask(question(name), { onText: (text) => texts.push(`${name}: ${text}`) }),
    );
    await turn();
    expect(asked().map(({ call }) => call.turns[0]?.content)).toEqual(['a', 'b']);
    link.receive({ type: 'claude.text', id: 2, text: 'Ec' });
    link.receive({ type: 'claude.answer', id: 2, answer: answer('Ecco') });
    await expect(answers[1]).resolves.toEqual(answer('Ecco'));
    await turn();
    expect(asked().map(({ call }) => call.turns[0]?.content)).toEqual(['a', 'b', 'c']);
    for (const id of [1, 3]) link.receive({ type: 'claude.answer', id, answer: answer('Sì') });
    await Promise.all(answers);
    // Late news of a question already closed.
    link.receive({ type: 'claude.text', id: 2, text: 'Ecco' });
    expect(texts).toEqual(['b: Ec']);
  });

  it('can be withdrawn', async () => {
    const { link, sent, asked } = bridge();
    const controller = new AbortController();
    const asking = link.ask(question('a'), { signal: controller.signal });
    await turn();
    controller.abort();
    await expect(asking).rejects.toMatchObject({ code: 'cancelled' });
    expect(sent.at(-1)).toEqual({ type: 'claude.abort', id: 1 });
    await expect(link.ask(question('b'), { signal: controller.signal })).rejects.toThrow();
    expect(asked()).toHaveLength(1);
  });

  it('are never repeated by the server: each one spends the plan of the person', async () => {
    const { link } = bridge();
    const asking = link.ask(question('a'));
    await turn();
    link.receive({ type: 'claude.error', id: 1, code: 'rate_limited' });
    await expect(asking).rejects.toMatchObject({ code: 'ai_rate_limited', retryable: false });
    for (const code of ['not_granted', 'upstream_error', 'missing', 'anything', 'constructor']) {
      expect(failureOf(code)).toMatchObject({ retryable: false, details: { reason: code } });
      expect(failureOf(code).message).toMatch(/[a-z]{3}/);
    }
    // Who has used up the plan has to wait for longer than who has asked too often.
    expect(failureOf('usage_limit').message).toContain('piano');
    expect(failureOf('rate_limited').message).toContain('un minuto');
    // The server knows how to go on without the photos.
    for (const code of ['image_rejected', 'images_unavailable']) {
      expect(failureOf(code).code).toBe('unsupported_media_type');
    }
  });
});
