/** Every part of every request, replaced by something made to break the server. */
import { API, type Endpoint } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { FakeComputer } from '../support/computer';
import {
  areaOf,
  createEverything,
  createQuestion,
  createTask,
  pathOf,
} from '../support/everything';
import { docx, jpeg, pdf, png } from '../support/files';
import { Harness, type TestUser } from '../support/harness';
import { localFetcher } from '../support/http';
import { hostileVariants, sampleOf, type Json } from '../support/samples';

const endpoints = Object.entries(API) as [string, Endpoint][];
let server: Harness;
let user: TestUser;
let computer: FakeComputer;
let owned: Record<string, string>;

/** What can be used only once is made again for each request. */
const fresh: Record<string, () => Promise<string>> = {
  answerRequest: () => createQuestion(server, computer),
  reportTask: () => createTask(server, computer),
};
/** Without these parts the rest of the body would not be read. */
const needed: Record<string, Record<string, Json>> = { reportTask: { number: 0 } };

beforeAll(async () => {
  // Every name is of this computer, so that no answer depends on the network.
  server = await Harness.start({ overrides: { fetcher: localFetcher() } });
  user = await server.signUp();
  computer = await FakeComputer.link(server, user);
  owned = await createEverything(server, user, computer);
  needed.sendMessage = { attachments: [{ kind: 'document', id: owned.documents ?? '' }] };
  // Every code is right, or nothing after it would be read.
  const { kv } = server.container;
  const take = kv.take.bind(kv);
  vi.spyOn(kv, 'take').mockImplementation(async (key) =>
    key.startsWith('computer-code:') ? user.user.id : take(key),
  );
  // Here nobody has to be slowed down.
  vi.spyOn(server.container.limiter, 'consume').mockResolvedValue({
    remaining: 1,
    resetSeconds: 1,
  });
}, 60_000);
afterAll(() => server.close());

interface Request {
  title: string;
  path: string;
  body?: string | Buffer;
  type?: string;
}

/** Of what never ends by itself, the beginning is enough. */
async function beginningOf(answer: Response): Promise<string> {
  const reader = answer.body?.getReader();
  const { value } = (await reader?.read()) ?? {};
  await reader?.cancel();
  return new TextDecoder().decode(value);
}

/** Sends the requests a few at a time. Gives those that the server did not answer as it should. */
async function broken(
  { method, computer: ofComputer, events, query }: Endpoint,
  requests: Request[],
): Promise<string[]> {
  const { headers } = ofComputer ? computer : user;
  const endless = events !== undefined && !query;
  const problems: string[] = [];
  const late: Request[] = [];
  const send = async (request: Request, alone = false) => {
    const { title, path, body, type = 'application/json' } = request;
    const start = performance.now();
    const answer = await fetch(`${server.url}${path}`, {
      method,
      headers: { ...headers, ...(body ? { 'content-type': type } : {}) },
      ...(body ? { body: body as BodyInit } : {}),
    });
    const text = endless && answer.ok ? await beginningOf(answer) : await answer.text();
    const ms = performance.now() - start;
    // Another service that is missing or does not answer is a reason, unlike a mistake of this one.
    const reason = answer.ok ? 'none' : /"code":"(\w+)"/.exec(text)?.[1];
    const slow = ms > 2_000;
    if (!reason || reason === 'internal_error' || (slow && alone)) {
      problems.push(`${title}: ${answer.status} in ${ms.toFixed(0)} ms ${text.slice(0, 200)}`);
    } else if (slow) {
      late.push(request);
    }
  };
  for (let index = 0; index < requests.length; index += 10) {
    await Promise.all(requests.slice(index, index + 10).map((request) => send(request)));
  }
  // It may have waited for the others of its group, on a busy computer.
  for (const request of late) await send(request, true);
  const errors = server.takeErrors().map((line) => JSON.parse(line) as { err?: Error });
  return [...problems, ...errors.map(({ err }) => `log: ${err?.message} ${err?.stack}`)];
}

/** An example that the server accepts, or what is put in it would never reach the bottom. */
function validSample(schema: z.ZodType): Json {
  const sample = sampleOf(schema);
  expect(schema.safeParse(sample).error).toBeUndefined();
  return sample;
}

const withQuery = (path: string, query: Record<string, Json>) =>
  `${path}?${new URLSearchParams(
    Object.entries(query).map(([name, value]) => [
      name,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]),
  ).toString()}`;

describe('a hostile client', () => {
  const taking = (part: 'body' | 'query') => endpoints.filter(([, endpoint]) => endpoint[part]);

  it.each(taking('body'))('cannot break %s with its body', async (name, endpoint) => {
    const sample = { ...(validSample(endpoint.body!) as Record<string, Json>), ...needed[name] };
    const requests: Request[] = [];
    for (const { title, value } of hostileVariants(sample)) {
      const id = (await fresh[name]?.()) ?? owned[areaOf(endpoint)] ?? '';
      requests.push({ title, path: pathOf(endpoint, id), body: JSON.stringify(value) });
    }
    expect(await broken(endpoint, requests)).toEqual([]);
  });

  it.each(taking('query'))('cannot break %s with its address', async (_name, endpoint) => {
    const path = pathOf(endpoint, owned[areaOf(endpoint)] ?? '');
    const { cursor, ...sample } = validSample(endpoint.query!) as Record<string, Json>;
    const variants = [...hostileVariants(sample)].filter(
      ({ value }) => value !== null && typeof value === 'object',
    );
    if (cursor) {
      const { id } = user.user;
      for (const position of [
        [1e308, id],
        [9e15, id],
        [-1e14, id],
        ['0000-01-01', id],
        [1, "' or 1=1"],
        [null],
        {},
      ]) {
        const text = Buffer.from(JSON.stringify(position)).toString('base64url');
        variants.push({ title: `cursor ${JSON.stringify(position)}`, value: { cursor: text } });
      }
    }
    const requests = variants
      .map(({ title, value }) => ({
        title,
        path: withQuery(path, value as Record<string, Json>),
      }))
      // Longer addresses are refused before they are read.
      .filter(({ path: address }) => address.length < 12_000);
    expect(await broken(endpoint, requests)).toEqual([]);
  });

  it('cannot break the reception of a file', async () => {
    const { path } = API.uploadDocument;
    const type = 'multipart/form-data; boundary=confine';
    const part = (headers: string, data: Buffer | string = 'Un testo') =>
      Buffer.concat([
        Buffer.from(`--confine\r\n${headers}\r\n\r\n`),
        Buffer.from(data),
        Buffer.from('\r\n'),
      ]);
    const named = (name: string) =>
      `content-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: text/plain`;
    const end = Buffer.from('--confine--\r\n');
    const whole = (...parts: Buffer[]) => Buffer.concat([...parts, end]);

    const names = [
      '',
      ' ',
      '\0',
      '../../../etc/passwd',
      'C:\\\\Windows\\\\win.ini',
      '"; name="altro',
      '%00.txt',
      '\u202egnp.txt',
      'x'.repeat(30_000),
    ].map((name) => ({
      title: `name ${name.slice(0, 30)}`,
      path,
      type,
      body: whole(part(named(name))),
    }));
    const contents = Object.entries({
      zeros: Buffer.alloc(5_000),
      'zeros in a text': 'Prima\0dopo',
      'half characters': Buffer.from([0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00]),
      'only the mark of the order': Buffer.from([0xff, 0xfe]),
      'not UTF-8': Buffer.from([0x43, 0x69, 0xf2, 0xc3, 0x28, 0xf0, 0x28, 0x8c, 0x28]),
      'one word': 'x'.repeat(300_000),
      'one letter per line': 'x\n'.repeat(150_000),
      'a deep page': `<!doctype html>${'<div>'.repeat(50_000)}testo`,
      'zeros in Word': docx(['Prima&#0;dopo', 'Prima\0dopo', '&#xD800;']),
      'half of a document': docx(['Un testo']).subarray(0, 400),
      'half of a PDF': pdf('Un testo').subarray(0, 300),
      'zeros in a PDF': pdf('Prima\\000dopo\\330'),
    }).map(([title, data]) => ({ title, path, type, body: whole(part(named('nota.txt'), data)) }));
    const forms = Object.entries({
      'nothing at all': [end],
      'no end': [part(named('nota.txt'))],
      'no headers': [Buffer.from('--confine\r\n\r\nUn testo\r\n'), end],
      'no name': [part('content-type: text/plain'), end],
      'not a file': [part('content-disposition: form-data; name="file"'), end],
      'many files': [...Array.from({ length: 50 }, () => part(named('nota.txt'))), end],
      'many fields': [
        ...Array.from({ length: 5_000 }, (_, index) =>
          part(`content-disposition: form-data; name="campo${index}"`),
        ),
        part(named('nota.txt')),
        end,
      ],
      'a name that changes what objects are': [
        part('content-disposition: form-data; name="__proto__"'),
        part(named('nota.txt')),
        end,
      ],
      'long headers': [part(`${named('nota.txt')}\r\nx-lungo: ${'x'.repeat(200_000)}`), end],
      garbage: [Buffer.from('\r\n--confin\0\xff--')],
    }).map(([title, parts]) => ({ title, path, type, body: Buffer.concat(parts) }));
    const types = ['multipart/form-data', 'multipart/form-data; boundary=', 'text/plain', '\t'].map(
      (other) => ({ title: `type ${other}`, path, type: other, body: whole(part(named('a.txt'))) }),
    );

    const pictures = Object.entries({
      'a picture': png(),
      'half of a picture': png(200, 200).subarray(0, 40),
      'the largest sizes there can be': jpeg(65_535, 65_535),
      zeros: Buffer.alloc(5_000),
    }).map(([title, data]) => ({
      title: `${title} as a photo`,
      path: API.uploadImage.path,
      type,
      body: whole(part(named('foto.jpg'), data)),
    }));

    const files = [...names, ...contents, ...forms, ...types];
    expect(await broken(API.uploadDocument, files)).toEqual([]);
    const photos = [...names, ...forms, ...types].map((request) => ({
      ...request,
      path: API.uploadImage.path,
    }));
    expect(await broken(API.uploadImage, [...pictures, ...photos])).toEqual([]);
    await server.idle();
    expect(server.takeErrors()).toEqual([]);
    const { items } = await user.api.call(API.listDocuments, { query: { limit: 100 } });
    expect(items.length).toBeGreaterThan(10);
    expect(items.filter(({ status }) => status === 'processing')).toEqual([]);
    for (const { id, status } of items) {
      const { text } = await user.api.call(API.readDocument, { params: { id }, query: {} });
      expect(text !== '').toBe(status === 'ready');
    }
  });

  it('cannot make anything unreadable', async () => {
    const requests = endpoints
      .filter(([, endpoint]) => endpoint.method === 'GET' && !endpoint.public && !endpoint.events)
      .map(([name, endpoint]) => ({
        title: name,
        path: withQuery(
          pathOf(endpoint, owned[areaOf(endpoint)] ?? ''),
          endpoint.path.endsWith('/search')
            ? { q: 'prova' }
            : name === 'getFinanceSummary'
              ? { from: '2026-01-01', to: '2026-12-31' }
              : {},
        ),
      }));
    expect(await broken(API.getMe, requests)).toEqual([]);
  });
});
