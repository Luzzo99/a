import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SafeFetcher } from '../../src/security/safe-fetch';

export interface MockRequest {
  method: string;
  url: URL;
  headers: IncomingMessage['headers'];
  body: string;
}
export interface MockAnswer {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
}

/** A local HTTP server that stands in for an external service. */
export class MockServer {
  readonly requests: MockRequest[] = [];
  url = '';
  private server: Server | undefined;

  constructor(
    public handler: (request: MockRequest) => MockAnswer | undefined | Promise<MockAnswer>,
  ) {}

  async start(): Promise<this> {
    this.server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        const request: MockRequest = {
          method: incoming.method ?? '',
          // A path may begin with two slashes, as if it were an address.
          url: new URL(`${this.url}${incoming.url ?? '/'}`),
          headers: incoming.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        };
        this.requests.push(request);
        void Promise.resolve(this.handler(request)).then((answer = { status: 404 }) => {
          const { status = 200, headers = {}, body } = answer;
          const raw = typeof body === 'string' || Buffer.isBuffer(body);
          response.writeHead(status, {
            'content-type': raw ? 'text/plain; charset=utf-8' : 'application/json',
            ...headers,
          });
          response.end(raw ? body : body === undefined ? undefined : JSON.stringify(body));
        });
      });
    });
    await new Promise<void>((resolve) => {
      this.server?.listen(0, '127.0.0.1', resolve);
    });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  take(): MockRequest[] {
    return this.requests.splice(0);
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}

/**
 * The real client for addresses chosen by users, with this machine in the role of the Internet.
 * Every name leads here, except the ones that begin with "interno".
 */
export function localFetcher(): SafeFetcher {
  return new SafeFetcher({
    resolve: async (name) => [
      { address: name.startsWith('interno') ? '10.0.0.1' : '127.0.0.1', family: 4 },
    ],
    allowsAddress: (address) => address === '127.0.0.1',
    allowsPort: () => true,
  });
}
