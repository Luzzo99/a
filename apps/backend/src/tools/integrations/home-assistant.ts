import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import type { SafeFetcher, SafeResponse } from '../../security/safe-fetch';

export const HomeAssistantCredentialsSchema = z.object({
  baseUrl: z.string(),
  accessToken: z.string(),
});
export type HomeAssistantCredentials = z.infer<typeof HomeAssistantCredentialsSchema>;

const StateSchema = z.object({
  entity_id: z.string(),
  state: z.string(),
  attributes: z.record(z.string(), z.unknown()).default({}),
});
export type HomeState = z.infer<typeof StateSchema>;

export class HomeAssistantClient {
  constructor(
    private readonly fetcher: SafeFetcher,
    private readonly credentials: HomeAssistantCredentials,
    private readonly allowPrivate: boolean,
  ) {}

  private async request(
    path: string,
    options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<SafeResponse> {
    const response = await this.fetcher.fetch(`${this.credentials.baseUrl}${path}`, {
      method: options.method,
      headers: {
        authorization: `Bearer ${this.credentials.accessToken}`,
        'content-type': 'application/json',
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      timeoutMs: 12_000,
      maxBytes: 8_000_000,
      allowPrivate: this.allowPrivate,
      sameOrigin: true,
    });
    if (response.status >= 200 && response.status < 300) return response;
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        'integration_not_connected',
        'Home Assistant ha rifiutato il token: ricollega il servizio',
      );
    }
    throw new AppError(
      'integration_error',
      `Home Assistant ha risposto con un errore (${response.status})`,
      { retryable: response.status >= 500 },
    );
  }

  private parse<T>(response: SafeResponse, schema: z.ZodType<T>): T {
    try {
      return schema.parse(JSON.parse(response.text()));
    } catch (error) {
      throw new AppError('integration_error', "L'indirizzo non risponde come Home Assistant", {
        cause: error,
        retryable: false,
      });
    }
  }

  /** Checks address and token. Returns the name of the home. */
  async check(): Promise<string> {
    const config = this.parse(
      await this.request('/api/config'),
      z.object({ location_name: z.string().optional(), version: z.string() }),
    );
    return config.location_name || 'Casa';
  }

  async states(signal?: AbortSignal): Promise<HomeState[]> {
    return this.parse(await this.request('/api/states', { signal }), z.array(StateSchema));
  }

  async state(entityId: string, signal?: AbortSignal): Promise<HomeState> {
    return this.parse(
      await this.request(`/api/states/${encodeURIComponent(entityId)}`, { signal }),
      StateSchema,
    );
  }

  async callService(
    domain: string,
    service: string,
    data: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.request(`/api/services/${domain}/${service}`, {
      method: 'POST',
      body: data,
      signal,
    });
  }
}
