import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { AppError, Semaphore, throwIfAborted } from '@jarvis/shared';

const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4');
}

const PUBLIC_IPV6 = new BlockList();
PUBLIC_IPV6.addSubnet('2000::', 3, 'ipv6');

// Ranges inside 2000::/3 that are reserved or embed an IPv4 address.
const RESERVED_IPV6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  RESERVED_IPV6.addSubnet(network, prefix, 'ipv6');
}

/** True only for addresses on the public Internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !PRIVATE.check(address, 'ipv4');
  if (family === 6)
    return PUBLIC_IPV6.check(address, 'ipv6') && !RESERVED_IPV6.check(address, 'ipv6');
  return false;
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** For addresses the user configured on a server installed at home. */
  allowPrivate?: boolean;
  /** Accept only this origin, also after redirects. */
  sameOrigin?: boolean;
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string>;
  url: string;
  body: Buffer;
  /** The body was longer than `maxBytes` and was cut. */
  truncated: boolean;
  text(): string;
}

type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

const systemResolver: Resolver = (hostname) => dnsLookup(hostname, { all: true });

/** Web ports, plus 8123, where Home Assistant listens. */
const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8123', '8443']);

export interface SafeFetcherOptions {
  resolve?: Resolver;
  /** Tests replace these two, because their servers run on this machine. */
  allowsAddress?: (address: string) => boolean;
  allowsPort?: (port: string) => boolean;
}

function blocked(message: string): AppError {
  return new AppError('blocked_url', message, { retryable: false });
}

/**
 * HTTP client for addresses chosen by users or by the model. It refuses private networks (SSRF):
 * the address is checked when the socket is opened, so a DNS answer that changes between the check
 * and the connection does not help. Redirects are followed by hand and checked the same way.
 */
export class SafeFetcher {
  private readonly resolve: Resolver;
  /**
   * The system looks for names in the few threads that also check the passwords: names whose servers
   * never answer must not keep all of them busy.
   */
  private readonly lookups = new Semaphore(2);
  private readonly allowsAddress: (address: string) => boolean;
  private readonly allowsPort: (port: string) => boolean;

  constructor(options: SafeFetcherOptions = {}) {
    this.resolve = options.resolve ?? systemResolver;
    this.allowsAddress = options.allowsAddress ?? isPublicAddress;
    this.allowsPort = options.allowsPort ?? ((port) => ALLOWED_PORTS.has(port));
  }

  async fetch(input: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
    const { maxRedirects = 4, timeoutMs = 15_000 } = options;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const start = this.check(input, options);
    let url = start;
    let method = options.method ?? 'GET';
    let body = options.body;
    let headers = options.headers ?? {};

    try {
      for (let hop = 0; ; hop += 1) {
        const response = await this.send(url, { ...options, method, body, headers, signal });
        const location = response.headers.location;
        if (response.status < 300 || response.status >= 400 || !location) return response;
        if (hop >= maxRedirects) throw blocked('Troppi reindirizzamenti');
        const next = this.check(new URL(location, url).toString(), options);
        if (next.origin !== url.origin) {
          if (options.sameOrigin) throw blocked('Il servizio rimanda a un altro indirizzo');
          // Credentials belong to the host they were written for.
          headers = Object.fromEntries(
            Object.entries(headers).filter(([name]) =>
              ['accept', 'accept-language', 'user-agent'].includes(name.toLowerCase()),
            ),
          );
        }
        if (response.status === 303 || (method === 'POST' && response.status < 303)) {
          method = 'GET';
          body = undefined;
        }
        url = next;
      }
    } catch (error) {
      throwIfAborted(options.signal);
      if (error instanceof AppError) throw error;
      if (timeout.aborted) {
        throw new AppError('timeout', `${start.hostname} non ha risposto in tempo`);
      }
      throw new AppError('integration_error', `Impossibile raggiungere ${start.hostname}`, {
        cause: error,
      });
    }
  }

  private check(input: string, options: SafeFetchOptions): URL {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw blocked('Indirizzo non valido');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw blocked('Sono ammessi solo indirizzi http e https');
    }
    if (url.username || url.password) throw blocked('Indirizzo con credenziali non ammesso');
    if (!options.allowPrivate) {
      if (!this.allowsPort(url.port)) throw blocked('Porta non ammessa');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) && !this.allowsAddress(host)) throw blocked('Indirizzo di rete privata');
    }
    return url;
  }

  private send(
    url: URL,
    options: SafeFetchOptions & { method: string; signal: AbortSignal },
  ): Promise<SafeResponse> {
    const { maxBytes = 2_000_000, allowPrivate = false } = options;
    // Node calls this right before connecting and uses exactly the address it returns.
    const lookup: LookupFunction = (hostname, lookupOptions, callback) => {
      const search = this.lookups.run(() => {
        throwIfAborted(options.signal);
        return this.resolve(hostname);
      });
      search.then(
        (addresses) => {
          const allowed = allowPrivate
            ? addresses
            : addresses.filter((entry) => this.allowsAddress(entry.address));
          const first = allowed[0];
          if (!first) {
            callback(blocked(`${hostname} non è un indirizzo pubblico`), '', 4);
          } else if (lookupOptions.all) {
            callback(null, allowed);
          } else {
            callback(null, first.address, first.family);
          }
        },
        (error: NodeJS.ErrnoException) => callback(error, '', 4),
      );
    };

    const requestOptions: RequestOptions = {
      method: options.method,
      headers: {
        'user-agent': 'JARVIS/1.0',
        accept: '*/*',
        ...options.headers,
        'accept-encoding': 'identity',
        ...(options.body === undefined
          ? {}
          : { 'content-length': Buffer.byteLength(options.body) }),
      },
      signal: options.signal,
      lookup,
      agent: false,
    };

    return new Promise((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const request = send(url, requestOptions, (response: IncomingMessage) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = (truncated: boolean) => {
          const body = Buffer.concat(chunks).subarray(0, maxBytes);
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(response.headers)) {
            if (value !== undefined)
              headers[name] = Array.isArray(value) ? value.join(', ') : value;
          }
          resolve({
            status: response.statusCode ?? 0,
            headers,
            url: url.toString(),
            body,
            truncated,
            text: () => decodeBody(body, headers['content-type'] ?? ''),
          });
        };
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > maxBytes) {
            finish(true);
            response.destroy();
          }
        });
        response.on('end', () => finish(false));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.end(options.body);
    });
  }
}

function decodeBody(body: Buffer, contentType: string): string {
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2_048).toString('latin1'))?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    return body.toString('utf8');
  }
}
