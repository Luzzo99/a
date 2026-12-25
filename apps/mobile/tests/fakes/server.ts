import { isAppError, type AppError, type EndpointRequest, type HttpRequest } from '@jarvis/shared';
import type { Endpoint, EndpointResponse } from '@jarvis/types';

interface Received {
  endpoint: Endpoint;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  token: string | null;
}
type Answer = (request: Received) => unknown;

const json = (status: number, value: unknown) => ({
  ok: status < 400,
  status,
  headers: { get: () => 'application/json' },
  text: () => Promise.resolve(value === undefined ? '' : JSON.stringify(value)),
  arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
  body: null,
});

/** The server as the app sees it: each test decides its answers. */
export class FakeServer {
  readonly requests: Received[] = [];
  /** With no network every request fails, as when the phone is in flight mode. */
  offline = false;
  private readonly answers = new Map<Endpoint, Answer>();

  install(): void {
    globalThis.fetch = ((url: string, request: HttpRequest) => this.receive(url, request)) as never;
  }

  reset(): void {
    this.requests.length = 0;
    this.offline = false;
    this.answers.clear();
  }

  /** `answer` can throw an `AppError`, which arrives as the server would send it. */
  on<E extends Endpoint>(
    endpoint: E,
    answer?:
      | EndpointResponse<E>
      | ((request: Received) => EndpointResponse<E> | Promise<EndpointResponse<E>>),
  ): this {
    this.answers.set(endpoint, typeof answer === 'function' ? (answer as Answer) : () => answer);
    return this;
  }

  received<E extends Endpoint>(endpoint: E): (Received & EndpointRequest<E>)[] {
    return this.requests.filter((request) => request.endpoint === endpoint) as never;
  }

  private async receive(url: string, { method, headers, body }: HttpRequest) {
    await Promise.resolve();
    if (this.offline) throw new TypeError('Network request failed');
    const { pathname, searchParams } = new URL(url);
    const segments = pathname.split('/');
    const endpoint = [...this.answers.keys()].find((candidate) => {
      const expected = candidate.path.split('/');
      return (
        candidate.method === method &&
        expected.length === segments.length &&
        expected.every((part, index) => part.startsWith(':') || part === segments[index])
      );
    });
    if (!endpoint) throw new Error(`No answer prepared for ${method} ${pathname}`);
    const names = endpoint.path.split('/');
    const received: Received = {
      endpoint,
      params: Object.fromEntries(
        names.flatMap((name, index) =>
          name.startsWith(':') ? [[name.slice(1), decodeURIComponent(segments[index] ?? '')]] : [],
        ),
      ),
      query: Object.fromEntries(searchParams),
      body: typeof body === 'string' ? JSON.parse(body) : body,
      token: headers.authorization?.replace('Bearer ', '') ?? null,
    };
    this.requests.push(received);
    try {
      return json(200, await this.answers.get(endpoint)?.(received));
    } catch (error) {
      if (!isAppError(error)) throw error;
      const { code, message, status, details } = error as AppError;
      return json(status, { error: { code, message, details } });
    }
  }
}
