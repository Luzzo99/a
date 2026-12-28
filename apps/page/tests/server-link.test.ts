import { describe, expect, it } from 'vitest';
import type { ToServer } from '../src/messages';
import { ServerLink } from '../src/page/server-link';

const url = (path: string) => new URL(path, 'https://pagina.example');
const bytes = (text: string) => new TextEncoder().encode(text);

function link() {
  const sent: ToServer[] = [];
  const server = new ServerLink((message) => sent.push(message));
  return { server, sent };
}

describe('the requests of the app', () => {
  it('carry everything that the network would carry', async () => {
    const { server, sent } = link();
    const answer = server.fetch(url('/v1/todos?state=open'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title":"Latte"}',
    });
    await Promise.resolve();
    expect(sent).toEqual([
      {
        type: 'request',
        id: 1,
        request: {
          method: 'POST',
          url: '/v1/todos?state=open',
          headers: { 'content-type': 'application/json' },
          body: '{"title":"Latte"}',
          file: null,
        },
      },
    ]);
    server.receive({
      type: 'answer.head',
      id: 1,
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
    server.receive({ type: 'answer.chunk', id: 1, data: bytes('{"id":') });
    server.receive({ type: 'answer.chunk', id: 1, data: bytes('"7"}') });
    server.receive({ type: 'answer.end', id: 1 });
    const response = await answer;
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ id: '7' });
  });

  it('send a file', async () => {
    const { server, sent } = link();
    const body = new FormData();
    body.set('file', new File(['ciao'], 'nota.txt', { type: 'text/plain' }));
    void server.fetch(url('/v1/documents'), { method: 'POST', body });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [message] = sent;
    if (message?.type !== 'request') throw new Error('Nothing was sent');
    expect(message.request.file).toMatchObject({ name: 'nota.txt', type: 'text/plain' });
    expect(new TextDecoder().decode(message.request.file?.data)).toBe('ciao');
  });

  it('have an answer without a body', async () => {
    const { server } = link();
    const answer = server.fetch(url('/v1/todos/1'), { method: 'DELETE' });
    await Promise.resolve();
    server.receive({ type: 'answer.head', id: 1, status: 204, headers: {} });
    server.receive({ type: 'answer.end', id: 1 });
    const response = await answer;
    expect(response.status).toBe(204);
    await expect(response.text()).resolves.toBe('');
  });

  it('stop when the app no longer wants them', async () => {
    const { server, sent } = link();
    const controller = new AbortController();
    const waiting = server.fetch(url('/v1/me'), { signal: controller.signal });
    await Promise.resolve();
    controller.abort(new Error('gone'));
    await expect(waiting).rejects.toThrow('gone');
    expect(sent.at(-1)).toEqual({ type: 'request.abort', id: 1 });

    const reading = server.fetch(url('/v1/events'));
    await Promise.resolve();
    server.receive({ type: 'answer.head', id: 2, status: 200, headers: {} });
    server.receive({ type: 'answer.chunk', id: 2, data: bytes('uno') });
    const reader = (await reading).body?.getReader();
    await expect(reader?.read()).resolves.toMatchObject({ done: false });
    await reader?.cancel();
    expect(sent.at(-1)).toEqual({ type: 'request.abort', id: 2 });
    // What was already on its way does no harm.
    server.receive({ type: 'answer.chunk', id: 2, data: bytes('due') });
    server.receive({ type: 'answer.end', id: 2 });
  });

  it('fail like a connection that falls', async () => {
    const { server } = link();
    const before = server.fetch(url('/v1/me'));
    const during = server.fetch(url('/v1/events'));
    await Promise.resolve();
    server.receive({ type: 'answer.broken', id: 1 });
    await expect(before).rejects.toBeInstanceOf(TypeError);
    server.receive({ type: 'answer.head', id: 2, status: 200, headers: {} });
    server.receive({ type: 'answer.broken', id: 2 });
    await expect((await during).text()).rejects.toBeInstanceOf(TypeError);
  });

  it('fail all together when the server goes away', async () => {
    const { server, sent } = link();
    const waiting = server.fetch(url('/v1/me'));
    const reading = server.fetch(url('/v1/events'));
    await Promise.resolve();
    server.receive({ type: 'answer.head', id: 2, status: 200, headers: {} });
    const body = new FormData();
    body.set('file', new File(['ciao'], 'nota.txt', { type: 'text/plain' }));
    // Its file is still being read: it must not leave for a server that is no longer there.
    const sending = server.fetch(url('/v1/documents'), { method: 'POST', body });
    const outcome = Promise.allSettled([waiting, reading.then((answer) => answer.text()), sending]);
    server.interrupt();
    for (const { status, reason } of (await outcome) as PromiseRejectedResult[]) {
      expect(status).toBe('rejected');
      expect(reason).toBeInstanceOf(TypeError);
    }
    expect(sent).toHaveLength(2);

    const next = server.fetch(url('/v1/me'));
    await Promise.resolve();
    server.receive({ type: 'answer.head', id: 3, status: 204, headers: {} });
    server.receive({ type: 'answer.end', id: 3 });
    expect((await next).status).toBe(204);
  });
});
