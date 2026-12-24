import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import type { SafeFetcher, SafeResponse } from '../../security/safe-fetch';

export const HttpApiCredentialsSchema = z.object({
  baseUrl: z.string(),
  headerName: z.string(),
  headerValue: z.string(),
});
export type HttpApiCredentials = z.infer<typeof HttpApiCredentialsSchema>;

/** A web service configured by the user. Requests can never leave its base address. */
export class HttpApiClient {
  constructor(
    private readonly fetcher: SafeFetcher,
    private readonly credentials: HttpApiCredentials,
    private readonly allowPrivate: boolean,
  ) {}

  resolve(path: string): string {
    const base = new URL(this.credentials.baseUrl);
    const prefix = base.pathname.replace(/\/+$/, '');
    const url = new URL(`${base.origin}${prefix}/${path.replace(/^\/+/, '')}`);
    const inside = url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
    if (url.origin !== base.origin || !inside) {
      throw new AppError('forbidden', "Il percorso esce dall'indirizzo del servizio collegato");
    }
    return url.toString();
  }

  async call(
    input: { method: string; path: string; body?: string | null },
    signal?: AbortSignal,
  ): Promise<SafeResponse> {
    const { headerName, headerValue } = this.credentials;
    return this.fetcher.fetch(this.resolve(input.path), {
      method: input.method,
      headers: {
        [headerName]: headerValue,
        accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
        ...(input.body ? { 'content-type': 'application/json' } : {}),
      },
      body: input.body ?? undefined,
      signal,
      timeoutMs: 20_000,
      maxBytes: 1_000_000,
      allowPrivate: this.allowPrivate,
      sameOrigin: true,
    });
  }
}
