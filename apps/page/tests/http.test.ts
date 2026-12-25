import { randomUUID } from 'node:crypto';
import { API, type Conversation } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pdf } from '../../backend/tests/support/files';
import { Harness, type TestUser } from '../../backend/tests/support/harness';
import type { PageRequest } from '../src/messages';
import { PageServer } from '../src/server/http';

/** The same requests, to the real server and to the one inside the page: the answers must be equal. */

let harness: Harness;
let page: PageServer;
let user: TestUser;

beforeAll(async () => {
  harness = await Harness.start();
  page = new PageServer(harness.container);
  user = await harness.signUp();
});
afterAll(async () => {
  page.close();
  await harness.close();
});

type Asked = Partial<PageRequest> & { url: string };

function complete(asked: Asked): PageRequest {
  const headers = {
    ...user.headers,
    ...(asked.body ? { 'content-type': 'application/json' } : {}),
  };
  return { method: 'GET', headers, body: null, file: null, ...asked };
}

/** Identifiers and times are different in every answer. */
const comparable = (text: string) =>
  text
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, 'TIME');

async function fromPage(asked: Asked, gone = new AbortController().signal) {
  let status = 0;
  let headers: Record<string, string> = {};
  let ended = '';
  const chunks: Uint8Array[] = [];
  await page.handle(
    complete(asked),
    {
      head: (code, values) => ((status = code), (headers = values)),
      chunk: (data) => chunks.push(data),
      end: () => (ended = 'end'),
      broken: () => (ended = 'broken'),
    },
    gone,
  );
  const type = headers['content-type']?.split(';')[0] ?? null;
  return { status, type, body: comparable(Buffer.concat(chunks).toString()), ended };
}

async function fromNetwork(asked: Asked) {
  const { method, url, headers, body, file } = complete(asked);
  const form = new FormData();
  if (file) form.set('file', new File([file.data], file.name, { type: file.type }));
  const response = await fetch(`${harness.url}${url}`, {
    method,
    headers,
    body: file ? form : body,
  });
  const type = response.headers.get('content-type')?.split(';')[0] ?? null;
  return { status: response.status, type, body: comparable(await response.text()), ended: 'end' };
}

const json = (value: unknown) => JSON.stringify(value);
const post = (url: string, body: string | null): Asked => ({ method: 'POST', url, body });
const file = (name: string, type: string, data: Buffer): Asked => ({
  method: 'POST',
  url: '/v1/documents',
  file: { name, type, data: new Uint8Array(data).buffer },
});

const REQUESTS: Record<string, [Asked, number]> = {
  'a public address': [{ url: '/v1/capabilities', headers: {} }, 200],
  'no session': [{ url: '/v1/me', headers: {} }, 401],
  'a false session': [{ url: '/v1/me', headers: { authorization: 'Bearer no' } }, 401],
  'the account': [{ url: '/v1/me' }, 200],
  'an address that does not exist': [{ url: '/v1/nothing' }, 404],
  'a method that does not exist': [{ url: '/v1/me', method: 'PUT', body: '{}' }, 404],
  'good parameters': [{ url: '/v1/todos?status=done&limit=3' }, 200],
  'a wrong parameter': [{ url: '/v1/todos?status=lost' }, 400],
  'a parameter given twice': [{ url: '/v1/todos?status=open&status=done' }, 400],
  'a wrong identifier': [{ url: '/v1/todos/abc' }, 400],
  'something that is not there': [{ url: `/v1/todos/${randomUUID()}` }, 404],
  'an address written badly': [{ url: '/v1/todos/%zz' }, 400],
  'a good body': [post('/v1/todos', json({ title: 'Latte però 🥛' })), 200],
  'a wrong body': [post('/v1/todos', json({ title: '' })), 400],
  'a body that is not an object': [post('/v1/todos', '{"title":'), 400],
  'a zero character': [post('/v1/todos', '{"title":"La\\u0000tte"}'), 200],
  'no body where one is needed': [post('/v1/todos', null), 400],
  'an answer without a body': [post('/v1/reports', json({ reason: 'other' })), 400],
  'a search': [{ url: '/v1/messages/search?q=ciao%20a%20tutti' }, 200],
  'a document': [file('Bolletta.pdf', 'application/pdf', pdf('Totale 84 euro')), 200],
  'a document that cannot be read': [
    file('a.exe', 'application/x-dosexec', Buffer.from('MZ')),
    415,
  ],
  'no file where one is needed': [post('/v1/documents', json({})), 400],
};

describe('the server inside the page', () => {
  it.each(Object.entries(REQUESTS))(
    'answers like the real one to %s',
    async (_name, [asked, status]) => {
      const expected = await fromNetwork(asked);
      expect(expected.status).toBe(status);
      expect(await fromPage(asked)).toEqual(expected);
    },
  );

  it('writes an answer while it is written', async () => {
    const talk = async (ask: typeof fromPage | typeof fromNetwork) => {
      const { id } = await user.api.call(API.createConversation, { body: {} });
      harness.model.reply('Ciao **Mario**, eccomi.');
      return ask(post(`/v1/conversations/${id}/messages`, json({ content: 'Ciao' })));
    };
    const expected = await talk(fromNetwork);
    expect(expected.type).toBe('text/event-stream');
    const events = ({ body }: { body: string }) =>
      new Set([...body.matchAll(/"type":"([\w.]+)"/g)].map(([, type]) => type));
    const answer = await talk(fromPage);
    expect(events(answer)).toEqual(events(expected));
    expect(answer).toMatchObject({ status: 200, type: 'text/event-stream', ended: 'end' });
    await harness.idle();
  });

  it('gives back the data in a file', async () => {
    const answer = await fromPage({ url: '/v1/me/export' });
    expect(answer).toMatchObject({ status: 200, ended: 'end' });
    const { conversations } = JSON.parse(answer.body) as { conversations: Conversation[] };
    expect(conversations.length).toBeGreaterThan(0);
  });

  it('stops telling the news to who has gone away', async () => {
    const gone = new AbortController();
    const watching = fromPage({ url: '/v1/events' }, gone.signal);
    setTimeout(() => gone.abort(), 100);
    await expect(watching).resolves.toMatchObject({ status: 200, type: 'text/event-stream' });
  });

  it('refuses a file that is too large before reading it', async () => {
    const answer = await fromPage(file('grande.txt', 'text/plain', Buffer.alloc(30_000_000, 'a')));
    expect(answer.status).toBe(413);
    expect(answer.body).toContain('payload_too_large');
  });
});
