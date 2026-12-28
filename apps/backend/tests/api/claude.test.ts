import { API } from '@jarvis/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  answering,
  failing,
  FakeClaudeCode,
  INIT,
  RESULT,
  message,
  type Reply,
  type Turn,
} from '../../../../packages/ai-engine/tests/support/claude-code';
import { answerOf, Harness, type TestUser } from '../support/harness';

/** The server of one person, whose answers come from the Claude Code of the same computer. */

let claude: FakeClaudeCode;
let server: Harness;
let anna: TestUser;

beforeEach(async () => {
  claude = await FakeClaudeCode.start();
  server = await Harness.start({
    configuredAi: true,
    env: { AI_PROVIDER: 'claude', CLAUDE_COMMAND: claude.program, MAX_ACCOUNTS: '1' },
  });
  anna = await server.signUp();
});
afterEach(async () => {
  await server.close();
  await claude.close();
});

/** What it is asked besides the conversation, such as a title, gets an answer that changes nothing. */
const aside = ({ started }: Turn) =>
  started.instructions.includes('"title"') ? '{"title":"Una prova"}' : '{"operations":[]}';
const isAside = ({ started: { args } }: Turn) => args.includes('--model=haiku');
/** Answers the conversation in this order, whatever else is asked meanwhile. */
function reply(...replies: Reply[]): void {
  const next = async (turn: Turn): Promise<string | { lines: Record<string, unknown>[] }> => {
    if (isAside(turn)) return aside(turn);
    const reply = replies.shift() ?? 'Va bene.';
    return typeof reply === 'function' ? reply(turn) : reply;
  };
  claude.reply(...Array.from({ length: 20 }, () => next));
}
const conversation = () => claude.turns.filter((turn) => !isAside(turn));
const markerOf = ({ started }: Turn) => /<call-(\w+) name=/.exec(started.instructions)?.[1];
const calling = (name: string, args: object) => (turn: Turn) =>
  `Subito.\n<call-${markerOf(turn)} name="${name}">\n${JSON.stringify(args)}\n</call-${markerOf(turn)}>`;

describe('Claude Code behind the server', () => {
  it('is told to the app, with what it can do', async () => {
    await expect(server.client().call(API.getCapabilities)).resolves.toMatchObject({
      ai: 'claude',
      webSearch: true,
      images: true,
      speech: false,
      voiceRealtime: false,
      standalone: false,
    });
  });

  it('is not asked anything before the consent of the person', async () => {
    await anna.api.call(API.setAiConsent, { body: { granted: false } });
    await expect(server.say(anna, 'Ciao')).rejects.toMatchObject({ code: 'consent_required' });
    await server.idle();
    expect(claude.started).toEqual([]);
  });

  it('answers, uses the tools of JARVIS and goes on in the same program', async () => {
    reply(calling('todo_create', { title: 'Comprare il pane' }), 'L’ho segnato.');
    const { conversationId, last } = await server.say(anna, 'Segna il pane');
    const answer = answerOf(last);
    expect(answer.content).toBe('Subito.\n\nL’ho segnato.');
    expect(answer.activities).toMatchObject([{ tool: 'todo_create', status: 'completed' }]);
    const { items } = await anna.api.call(API.listTodos, { query: {} });
    expect(items).toMatchObject([{ title: 'Comprare il pane' }]);

    const [first, second] = conversation();
    expect(first?.texts.at(-1)).toContain('Segna il pane');
    expect(first?.started.instructions).toContain('Sei JARVIS');
    const clock = /Data e ora: [a-zì]+ \d+/;
    expect(first?.started.instructions).not.toMatch(clock);
    expect(first?.texts.join('\n')).toMatch(clock);
    expect(second?.started).toBe(first?.started);
    expect(second?.texts).toHaveLength(1);
    expect(second?.texts[0]).toMatch(/^<result-\w+ name="todo_create">/);

    // The next message is a new conversation for the program, that finds the old one written there.
    reply('Il pane.');
    await server.say(anna, 'Che cosa ho segnato?', conversationId);
    const third = conversation().at(-1);
    expect(third?.before).toBe(0);
    expect(third?.started.instructions).toBe(first?.started.instructions);
    expect(third?.texts.join('\n')).toMatch(/Segna il pane[\s\S]*L’ho segnato[\s\S]*Che cosa ho/);
  });

  it('counts what was really read and written', async () => {
    reply('Eccomi.');
    await server.say(anna, 'Ciao');
    await server.idle();
    const { tokens } = await anna.api.call(API.getUsage);
    // Also the title and the memories: each answer of the stand-in says 1,002 and 20.
    expect(tokens.used).toBe(claude.turns.length * 1_022);
  });

  it('searches the web by itself, with nothing of the conversation', async () => {
    const results = [{ content: [{ title: 'Meteo', url: 'https://meteo.example/genova' }] }];
    const found: Reply = {
      lines: [
        INIT,
        { type: 'user', tool_use_result: { results } },
        ...message('Domani a Genova c’è il sole.'),
        RESULT,
      ],
    };
    reply(calling('web_search', { query: 'meteo Genova domani' }), found, 'Domani sole.');
    const { last } = await server.say(anna, 'Mi sposo domani a Genova: che tempo fa?');
    if (last.type !== 'run.approval_required') throw new Error('The permission was not asked');
    for (const { id } of last.approvals) {
      const body = { decision: 'approve' as const };
      await anna.api.call(API.decideApproval, { params: { id }, body });
    }
    await server.idle();
    const search = conversation().find(({ started }) => started.args.includes('--tools=WebSearch'));
    expect(search?.texts).toEqual(['meteo Genova domani']);
    expect(search?.started.instructions).not.toMatch(/sposo|Anna/);
    expect(search?.started.args).toContain('--model=sonnet');
    const { items } = await anna.api.call(API.listMessages, {
      params: { id: last.approvals[0]?.conversationId ?? '' },
      query: {},
    });
    expect(items[0]).toMatchObject({
      content: expect.stringContaining('Domani sole.'),
      citations: { sources: [{ url: 'https://meteo.example/genova' }] },
    });
  });

  it('says that somebody has to sign in on the computer', async () => {
    reply(failing('authentication_failed', 'Not logged in · Please run /login'));
    const { last } = await server.say(anna, 'Ciao');
    expect(last).toMatchObject({
      type: 'run.failed',
      error: { code: 'ai_not_configured', message: expect.stringContaining('accesso a Claude') },
    });
    expect(conversation()).toHaveLength(1);
  });

  it('says when the plan starts again, without insisting', async () => {
    const limits = { status: 'rejected', resetsAt: Date.now() / 1_000 + 3_600 };
    const { lines } = failing('rate_limit', "You've hit your 5-hour limit", 429);
    reply({ lines: [{ type: 'rate_limit_event', rate_limit_info: limits }, ...lines] });
    const { last } = await server.say(anna, 'Ciao');
    expect(last).toMatchObject({
      type: 'run.failed',
      error: { code: 'ai_rate_limited', message: expect.stringContaining('Riprende') },
    });
    expect(conversation()).toHaveLength(1);
  });

  it('stops writing when the person says so', async () => {
    const { lines } = answering('Mai detto');
    reply({ lines: [INIT, ...message('Allora', null), { wait: 60_000 }, ...lines] });
    const { id } = await anna.api.call(API.createConversation, { body: {} });
    const said = anna.api.stream(
      API.sendMessage,
      (event) => {
        if (event.type === 'run.delta') {
          void anna.api.call(API.cancelRun, { params: { id: event.runId } });
        }
      },
      { params: { id }, query: {}, body: { content: 'Racconta' } },
    );
    await said;
    const { pid } = conversation()[0]?.started ?? { pid: 0 };
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });
});
