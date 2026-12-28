import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageCall, ToServer } from '../src/messages';

/** The page around it, with a Claude that says what the test wants. */
const sample = Object.assign(vi.fn(), { limits: vi.fn() });
const touches: (() => void)[] = [];
const touch = () => touches.forEach((listener) => listener());

const call = (tier: PageCall['tier']): PageCall => ({
  turns: [{ role: 'user', content: 'Ciao' }],
  photos: [],
  tier,
  webSearch: false,
});

async function link() {
  vi.resetModules();
  const { ClaudeLink } = await import('../src/page/claude');
  const sent: ToServer[] = [];
  return { link: new ClaudeLink((message) => sent.push(message)), sent };
}

beforeEach(() => {
  vi.useFakeTimers();
  touches.length = 0;
  sample.mockReset().mockResolvedValue({ text: 'Ecco', truncated: false });
  sample.limits.mockReset().mockResolvedValue({
    webSearch: {},
    images: { maxCount: 4 },
    modelTiers: ['default', 'quick', 'inherit'],
  });
  vi.stubGlobal('window', {
    claude: { use: (name: string) => Promise.resolve(name === 'sample' ? sample : null) },
    addEventListener: (_type: string, listener: () => void) => touches.push(listener),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the link with Claude', () => {
  it('says what Claude can do, and asks nothing before the first touch', async () => {
    const { link: claude, sent } = await link();
    await claude.introduce();
    expect(sent).toEqual([{ type: 'claude', webSearch: true, photos: 4 }]);
    const asking = claude.call(1, call('chosen'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sample).not.toHaveBeenCalled();
    touch();
    await asking;
    expect(sample.mock.calls[0]?.[1]).toMatchObject({ modelTier: 'inherit', cache: false });
    expect(sent.at(-1)).toMatchObject({ type: 'claude.answer', id: 1, answer: { text: 'Ecco' } });
  });

  it('does not ask what nobody waits for any more', async () => {
    const { link: claude } = await link();
    const asking = [claude.call(1, call('chosen')), claude.call(2, call('default'))];
    await vi.advanceTimersByTimeAsync(1_000);
    claude.abortAll();
    touch();
    await Promise.all(asking);
    expect(sample).not.toHaveBeenCalled();
    // The server that comes after it asks as before.
    await claude.call(3, call('chosen'));
    expect(sample).toHaveBeenCalledTimes(1);
  });

  it('does not wait for ever to know what Claude can do', async () => {
    sample.limits.mockReturnValue(new Promise(() => undefined));
    const { link: claude, sent } = await link();
    touch();
    const opening = claude.introduce();
    const asking = claude.call(1, call('chosen'));
    await vi.advanceTimersByTimeAsync(14_000);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([opening, asking]);
    expect(sent[0]).toEqual({ type: 'claude', webSearch: false, photos: 0 });
    expect(sent[1]).toMatchObject({ type: 'claude.answer', id: 1 });
    // The choice is left to it: an older one would refuse the word.
    expect(sample.mock.calls[0]?.[1]).not.toHaveProperty('modelTier');
    // From here on nobody waits.
    await claude.call(2, call('chosen'));
    expect(sent.at(-1)).toMatchObject({ type: 'claude.answer', id: 2 });
  });

  it('tells apart who asks too often from who has used up the plan', async () => {
    const { link: claude, sent } = await link();
    touch();
    for (const error of [
      { code: 'rate_limited' },
      { code: 'rate_limited', reason: 'usage_limit' },
      null,
    ]) {
      sample.mockRejectedValueOnce(error);
      await claude.call(1, call('default'));
    }
    expect(sent.map((message) => 'code' in message && message.code)).toEqual([
      'rate_limited',
      'usage_limit',
      'unknown',
    ]);
  });
});
