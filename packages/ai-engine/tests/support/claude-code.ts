import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A Claude Code that has started, and what it was started with. */
export interface Started {
  pid: number;
  args: string[];
  instructions: string;
  env: Record<string, string>;
  folder: string;
}
/** One question received by a Claude Code. */
export interface Turn {
  started: Started;
  /** Everything received, as text: the photos are only named. */
  texts: string[];
  content: { type: string; text?: string; source?: { media_type: string; data: string } }[];
  /** How many questions this Claude Code had received before. */
  before: number;
}
type Line = Record<string, unknown> & { wait?: number };
export interface Written {
  lines: Line[];
  /** Ends right after. */
  exit?: number;
}
export type Reply =
  string | Written | ((turn: Turn) => string | Written | Promise<string | Written>);

const event = (type: string, rest: object = {}) => ({
  type: 'stream_event',
  parent_tool_use_id: null,
  event: { type, ...rest },
});

/** What Claude Code writes while it answers with a text, a piece at a time. */
export const message = (text: string, stop: string | null = 'end_turn'): Line[] => [
  event('message_start', { message: { content: [] } }),
  event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
  ...(text.match(/[\s\S]{1,12}/g) ?? []).map((piece) =>
    event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: piece } }),
  ),
  event('content_block_stop', { index: 0 }),
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } },
  ...(stop
    ? [event('message_delta', { delta: { stop_reason: stop } }), event('message_stop')]
    : []),
];
const USAGE = {
  input_tokens: 2,
  cache_creation_input_tokens: 100,
  cache_read_input_tokens: 900,
  output_tokens: 20,
};
export const INIT: Line = { type: 'system', subtype: 'init', tools: [], model: 'claude-test-5' };
export const RESULT: Line = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  stop_reason: 'end_turn',
  usage: USAGE,
};

/** The lines of an answer that went well. */
export const answering = (text: string): Written => ({
  lines: [INIT, ...message(text), { ...RESULT, result: text }],
});

/** The lines of one that went wrong, as the real program writes them. */
export const failing = (error: string, said: string, status: number | null = null): Written => ({
  lines: [
    INIT,
    {
      type: 'assistant',
      error,
      message: { role: 'assistant', content: [{ type: 'text', text: said }] },
    },
    { ...RESULT, is_error: true, api_error_status: status, stop_reason: null, result: said },
  ],
  exit: 1,
});

/** The text with which Claude asks JARVIS for one of its tools, in the way it has been told. */
export const calling = (tool: string, args: object) => (turn: Turn) => {
  const [, marker] = /<call-(\w+) name=/.exec(turn.started.instructions) ?? [];
  return `Subito.\n<call-${marker} name="${tool}">\n${JSON.stringify(args)}\n</call-${marker}>`;
};

/** What JARVIS asks besides the conversation, such as a title: it goes to the quick model. */
const isAside = ({ started }: Turn) => started.args.includes('--model=haiku');

/** Decides what the stand-ins for Claude Code write, and keeps what they were asked. */
export class FakeClaudeCode {
  readonly started: Started[] = [];
  readonly turns: Turn[] = [];
  signedIn = true;
  /** The script that stands in for the program. */
  program = '';
  /** Where the test answers. */
  url = '';
  private readonly replies: Reply[] = [];
  private readonly said: Reply[] = [];
  private server!: Server;

  static async start(): Promise<FakeClaudeCode> {
    const fake = new FakeClaudeCode();
    fake.server = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on('data', (part: Buffer) => parts.push(part));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(parts).toString()) as Started & Turn;
        void fake.answer(request.url ?? '', body).then((answer) => {
          response.end(JSON.stringify(answer));
        });
      });
    });
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    fake.url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    // The real one gets nothing but its options: the address has to be written somewhere.
    fake.program = path.join(await mkdtemp(path.join(tmpdir(), 'fake-claude-')), 'claude.mjs');
    const module = new URL('fake-claude.mjs', import.meta.url).href;
    await writeFile(
      fake.program,
      `process.argv.splice(2, 0, '${fake.url}');\nawait import('${module}');\n`,
    );
    return fake;
  }

  /** What the next questions are answered with, in order. */
  reply(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  /** Answers the conversation in this order, whatever else JARVIS asks meanwhile. */
  converse(...replies: Reply[]): void {
    this.said.push(...replies);
  }

  /** The questions of the conversation, without what JARVIS asks besides it. */
  get conversation(): Turn[] {
    return this.turns.filter((turn) => !isAside(turn));
  }

  get last(): Turn {
    const turn = this.turns.at(-1);
    if (!turn) throw new Error('Nobody has asked anything');
    return turn;
  }

  private async answer(url: string, body: Started & Turn): Promise<object> {
    if (url === '/auth') return { exit: this.signedIn ? 0 : 1 };
    if (url === '/start') {
      this.started.push(body);
      return {};
    }
    const started = this.started.find(({ pid }) => pid === body.pid);
    if (!started) throw new Error('A question for nobody');
    const turn: Turn = {
      started,
      content: body.content,
      texts: body.content.map((block) => block.text ?? `[${block.source?.media_type}]`),
      before: this.turns.filter((other) => other.started === started).length,
    };
    this.turns.push(turn);
    const reply = this.replies.shift() ?? this.answerTo(turn);
    const written = typeof reply === 'function' ? await reply(turn) : reply;
    return typeof written === 'string' ? answering(written) : written;
  }

  /** What the test has not decided gets an answer that changes nothing. */
  private answerTo(turn: Turn): Reply {
    if (!isAside(turn)) return this.said.shift() ?? 'Va bene.';
    return turn.started.instructions.includes('"title"')
      ? '{"title":"Una prova"}'
      : '{"operations":[]}';
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    this.server.close();
    await rm(path.dirname(this.program), { recursive: true, force: true });
  }
}
