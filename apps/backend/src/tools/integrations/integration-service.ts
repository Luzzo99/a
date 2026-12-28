import { createHash } from 'node:crypto';
import { scopeDefinition, scopesOf } from '@jarvis/permissions';
import { AppError, isAppError, type Clock, type Logger } from '@jarvis/shared';
import type {
  ConnectHttpApiRequestSchema,
  IntegrationInfo,
  IntegrationProvider,
  Locale,
  Scope,
  StartOAuthRequest,
} from '@jarvis/types';
import { z } from 'zod';
import type { KeyValueStore } from '../../core/kv';
import { toJson, type Database, type Queryable, type Transaction } from '../../database/client';
import type { AuditLog } from '../../security/audit';
import { randomToken, type SecretBox } from '../../security/crypto';
import type { PermissionService } from '../../security/permission-service';
import type { SafeFetcher } from '../../security/safe-fetch';
import {
  GoogleAccessLost,
  GoogleClient,
  GoogleCredentialsSchema,
  type GoogleCredentials,
  type GoogleOAuth,
} from './google';
import {
  HomeAssistantClient,
  HomeAssistantCredentialsSchema,
  type HomeAssistantCredentials,
} from './home-assistant';
import { HttpApiClient, HttpApiCredentialsSchema, type HttpApiCredentials } from './http-api';

const OAUTH_TTL_SECONDS = 600;
const RENEW_BEFORE_MS = 60_000;

const TEXT: Record<IntegrationProvider, Record<Locale, { name: string; description: string }>> = {
  google: {
    it: { name: 'Google', description: 'Calendario, Gmail, Contatti e Drive.' },
    en: { name: 'Google', description: 'Calendar, Gmail, Contacts and Drive.' },
  },
  home_assistant: {
    it: {
      name: 'Home Assistant',
      description:
        'Luci, clima e altri dispositivi di casa. Serve un token di accesso a lunga durata.',
    },
    en: {
      name: 'Home Assistant',
      description: 'Lights, climate and other home devices. Requires a long-lived access token.',
    },
  },
  http_api: {
    it: {
      name: 'API personalizzata',
      description: 'Un servizio esterno con interfaccia HTTP, protetto da una chiave.',
    },
    en: {
      name: 'Custom API',
      description: 'An external service with an HTTP interface, protected by a key.',
    },
  },
  device: {
    it: {
      name: 'Questo telefono',
      description: "Calendario e contatti del dispositivo, disponibili mentre l'app è aperta.",
    },
    en: {
      name: 'This phone',
      description: 'Calendar and contacts on this device, available while the app is open.',
    },
  },
  computer: {
    it: {
      name: 'Computer',
      description: 'Progetti, file, terminale e Claude Code sul tuo PC, con un account riservato.',
    },
    en: {
      name: 'Computer',
      description: 'Projects, files, terminal and Claude Code on your PC, with an account apart.',
    },
  },
};

const AUTH_TYPE: Record<IntegrationProvider, IntegrationInfo['authType']> = {
  google: 'oauth',
  home_assistant: 'token',
  http_api: 'token',
  device: 'device',
  computer: 'code',
};

interface IntegrationRow {
  provider: IntegrationProvider;
  status: 'connected' | 'error';
  account_label: string | null;
  credentials: string | null;
  config: Record<string, unknown>;
  last_error: string | null;
  connected_at: Date;
}

const PendingOAuthSchema = z.object({
  userId: z.string(),
  verifier: z.string(),
  returnUrl: z.string(),
});

export interface IntegrationServiceOptions {
  db: Database;
  kv: KeyValueStore;
  box: SecretBox;
  permissions: PermissionService;
  audit: AuditLog;
  fetcher: SafeFetcher;
  google: GoogleOAuth | null;
  allowPrivate: boolean;
  /** No other service can be reached from inside a page. */
  standalone: boolean;
  /** Where the browser may go after an authorization. */
  appScheme: string;
  webOrigins: readonly string[];
  clock: Clock;
  logger: Logger;
}

/** Services connected by the user: credentials, permissions, state and disconnection. */
export class IntegrationService {
  /** Renewals in progress, so that parallel tools do not renew the same token twice. */
  private readonly renewals = new Map<string, Promise<GoogleCredentials>>();

  constructor(private readonly options: IntegrationServiceOptions) {}

  available(): IntegrationProvider[] {
    if (this.options.standalone) return [];
    return (Object.keys(TEXT) as IntegrationProvider[]).filter(
      (provider) => provider !== 'google' || this.options.google !== null,
    );
  }

  async list(userId: string, locale: Locale): Promise<IntegrationInfo[]> {
    const { db, permissions } = this.options;
    const [{ rows }, access] = await Promise.all([
      db.query<IntegrationRow>('select * from integrations where user_id = $1', [userId]),
      permissions.snapshot(userId),
    ]);
    const available = new Set(this.available());
    return (Object.keys(TEXT) as IntegrationProvider[]).map((provider) => {
      const row = rows.find((candidate) => candidate.provider === provider);
      return {
        provider,
        ...TEXT[provider][locale],
        authType: AUTH_TYPE[provider],
        status: row?.status ?? (available.has(provider) ? 'disconnected' : 'not_configured'),
        accountLabel: row?.account_label ?? null,
        lastError: row?.last_error ?? null,
        connectedAt: row?.connected_at.toISOString() ?? null,
        permissions: permissions.describe(provider, access, locale),
      };
    });
  }

  private context(userId: string, provider: IntegrationProvider): string {
    return `integration:${userId}:${provider}`;
  }

  private async save(
    userId: string,
    provider: IntegrationProvider,
    input: { label: string; credentials: object | null; config?: object; scopes: Scope[] },
    transaction?: Transaction,
  ): Promise<void> {
    const { db, box, permissions, audit } = this.options;
    const store = async (tx: Transaction) => {
      await tx.query(
        `insert into integrations (user_id, provider, status, account_label, credentials, config)
         values ($1, $2, 'connected', $3, $4, $5)
         on conflict (user_id, provider) do update
           set status = 'connected', account_label = excluded.account_label,
               credentials = excluded.credentials, config = excluded.config,
               last_error = null, connected_at = now()`,
        [
          userId,
          provider,
          input.label,
          input.credentials &&
            box.encrypt(JSON.stringify(input.credentials), this.context(userId, provider)),
          toJson({ ...input.config, scopes: input.scopes }),
        ],
      );
      // The permissions are exactly those just chosen, also when connecting again.
      await permissions.revoke(
        userId,
        scopesOf(provider).map(({ scope }) => scope),
        tx,
      );
      await permissions.grant(userId, input.scopes, tx);
      await audit.record(
        {
          userId,
          actor: 'user',
          action: 'integration.connected',
          target: provider,
          metadata: { scopes: input.scopes },
        },
        tx,
      );
    };
    await (transaction ? store(transaction) : db.transaction(store));
  }

  private async load<T>(
    userId: string,
    provider: IntegrationProvider,
    schema: z.ZodType<T>,
    db: Queryable = this.options.db,
  ): Promise<{ row: IntegrationRow; credentials: T }> {
    const { rows } = await db.query<IntegrationRow>(
      'select * from integrations where user_id = $1 and provider = $2',
      [userId, provider],
    );
    const row = rows[0];
    if (!row?.credentials || row.status !== 'connected') {
      throw new AppError(
        'integration_not_connected',
        `${TEXT[provider].it.name} non è collegato: puoi collegarlo in Impostazioni > Integrazioni`,
      );
    }
    const text = this.options.box.decrypt(row.credentials, this.context(userId, provider));
    return { row, credentials: schema.parse(JSON.parse(text)) };
  }

  /**
   * Gives or removes one permission. A service can only be given what it was connected with: more
   * than that must be chosen again on the service itself.
   */
  async setPermission(userId: string, scope: Scope, granted: boolean): Promise<void> {
    const { db, permissions, audit } = this.options;
    const { provider } = scopeDefinition(scope);
    if (granted && provider) {
      const { rows } = await db.query<{ scopes: Scope[] | null }>(
        `select config -> 'scopes' as scopes from integrations
         where user_id = $1 and provider = $2 and status = 'connected'`,
        [userId, provider],
      );
      if (!rows[0]?.scopes?.includes(scope)) {
        throw new AppError(
          'integration_not_connected',
          `Per concedere questa autorizzazione collega di nuovo ${TEXT[provider].it.name}`,
        );
      }
    }
    await db.transaction(async (tx) => {
      if (granted) await permissions.grant(userId, [scope], tx);
      else await permissions.revoke(userId, [scope], tx);
      await audit.record(
        {
          userId,
          actor: 'user',
          action: granted ? 'permission.granted' : 'permission.revoked',
          target: scope,
        },
        tx,
      );
    });
  }

  /** Tells Google to forget the access given to an account that is about to be deleted. */
  async revokeAll(userId: string): Promise<void> {
    if (!this.options.google) return;
    try {
      const { credentials } = await this.load(userId, 'google', GoogleCredentialsSchema);
      await this.options.google.revoke(credentials);
    } catch (error) {
      if (isAppError(error) && error.code === 'integration_not_connected') return;
      this.options.logger.warn({ err: error }, 'google token not revoked');
    }
  }

  private async markBroken(userId: string, provider: IntegrationProvider, error: AppError) {
    await this.options.db.query(
      `update integrations set status = 'error', last_error = $3 where user_id = $1 and provider = $2`,
      [userId, provider, error.message],
    );
  }

  async disconnect(
    userId: string,
    provider: IntegrationProvider,
    transaction?: Transaction,
  ): Promise<void> {
    const { db, permissions, audit } = this.options;
    // The local copy is deleted in any case, which is what the user asked for.
    if (provider === 'google') await this.revokeAll(userId);
    const forget = async (tx: Transaction) => {
      const { rowCount } = await tx.query(
        'delete from integrations where user_id = $1 and provider = $2',
        [userId, provider],
      );
      if (rowCount === 0) throw new AppError('not_found', 'Servizio non collegato');
      await permissions.revoke(
        userId,
        scopesOf(provider).map(({ scope }) => scope),
        tx,
      );
      await audit.record(
        { userId, actor: 'user', action: 'integration.disconnected', target: provider },
        tx,
      );
    };
    await (transaction ? forget(transaction) : db.transaction(forget));
  }

  // Google --------------------------------------------------------------------------------------------

  private requireGoogle(): GoogleOAuth {
    if (this.options.google) return this.options.google;
    throw new AppError(
      'integration_not_configured',
      'Su questo server Google non è configurato: servono GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET',
    );
  }

  async startGoogle(userId: string, input: StartOAuthRequest): Promise<string> {
    const { kv, appScheme, webOrigins } = this.options;
    const google = this.requireGoogle();
    const returnsToApp = input.returnUrl.startsWith(`${appScheme}://`);
    const returnsToWeb = webOrigins.some(
      (origin) => input.returnUrl === origin || input.returnUrl.startsWith(`${origin}/`),
    );
    if (!returnsToApp && !returnsToWeb) {
      throw new AppError('validation_error', 'Indirizzo di ritorno non ammesso');
    }
    const foreign = input.scopes.filter(
      (scope) => !this.options.permissions.isProviderScope(scope, 'google'),
    );
    if (foreign.length > 0) {
      throw new AppError('validation_error', 'Autorizzazioni non valide per Google');
    }
    const state = randomToken();
    const verifier = randomToken(48);
    await kv.set(
      `oauth:${state}`,
      JSON.stringify({ userId, verifier, returnUrl: input.returnUrl }),
      OAUTH_TTL_SECONDS,
    );
    return google.authorizeUrl({
      state,
      challenge: createHash('sha256').update(verifier).digest('base64url'),
      scopes: input.scopes,
    });
  }

  /**
   * Google sends the browser here. The browser is not authenticated, so nothing is connected yet:
   * the result goes back to the app, which completes the operation as the signed-in user. A link
   * sent to somebody else therefore cannot attach their Google account to another profile.
   */
  async googleReturnUrl(query: { state: string; code?: string; error?: string }): Promise<string> {
    const stored = await this.options.kv.get(`oauth:${query.state}`);
    if (!stored) throw new AppError('unauthenticated', 'La richiesta è scaduta: riprova dall’app');
    const { returnUrl } = PendingOAuthSchema.parse(JSON.parse(stored));
    const params = new URLSearchParams(
      query.code ? { state: query.state, code: query.code } : { error: query.error ?? 'failed' },
    );
    return `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}${params.toString()}`;
  }

  async completeGoogle(userId: string, input: { state: string; code: string }): Promise<void> {
    const google = this.requireGoogle();
    const stored = await this.options.kv.take(`oauth:${input.state}`);
    const pending = stored ? PendingOAuthSchema.parse(JSON.parse(stored)) : null;
    if (pending?.userId !== userId) {
      throw new AppError('forbidden', 'La richiesta è scaduta o appartiene a un altro account');
    }
    const { credentials, scopes, email } = await google.exchange(input.code, pending.verifier);
    if (scopes.length === 0) {
      throw new AppError('forbidden', 'Su Google non hai concesso nessuna autorizzazione');
    }
    await this.save(userId, 'google', { label: email ?? 'Google', credentials, scopes });
  }

  async google(userId: string): Promise<GoogleClient> {
    const { clock } = this.options;
    const google = this.requireGoogle();
    let { credentials } = await this.load(userId, 'google', GoogleCredentialsSchema);
    return new GoogleClient(google.urls, async (renew) => {
      if (renew || credentials.expiresAt - clock().getTime() < RENEW_BEFORE_MS) {
        credentials = await this.renewGoogle(userId, google, credentials);
      }
      return credentials.accessToken;
    });
  }

  private renewGoogle(
    userId: string,
    google: GoogleOAuth,
    credentials: GoogleCredentials,
  ): Promise<GoogleCredentials> {
    const running = this.renewals.get(userId);
    if (running) return running;
    const renewal = google
      .refresh(credentials)
      .then(
        async (fresh) => {
          await this.options.db.query(
            `update integrations set credentials = $2 where user_id = $1 and provider = 'google'`,
            [
              userId,
              this.options.box.encrypt(JSON.stringify(fresh), this.context(userId, 'google')),
            ],
          );
          return fresh;
        },
        async (error: unknown) => {
          if (error instanceof GoogleAccessLost) await this.markBroken(userId, 'google', error);
          throw error;
        },
      )
      .finally(() => this.renewals.delete(userId));
    this.renewals.set(userId, renewal);
    return renewal;
  }

  // Home Assistant ----------------------------------------------------------------------------------------

  private assertSecure(baseUrl: string): string {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && !this.options.allowPrivate) {
      throw new AppError(
        'validation_error',
        'Serve un indirizzo https raggiungibile da Internet, per esempio quello di Nabu Casa',
      );
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  }

  private homeAssistantClient(credentials: HomeAssistantCredentials): HomeAssistantClient {
    return new HomeAssistantClient(this.options.fetcher, credentials, this.options.allowPrivate);
  }

  async connectHomeAssistant(userId: string, input: HomeAssistantCredentials): Promise<void> {
    const credentials = { ...input, baseUrl: this.assertSecure(input.baseUrl) };
    let label: string;
    try {
      label = await this.homeAssistantClient(credentials).check();
    } catch (error) {
      throw isAppError(error) && error.code === 'integration_not_connected'
        ? new AppError('validation_error', 'Home Assistant non accetta questo token')
        : error;
    }
    await this.save(userId, 'home_assistant', {
      label,
      credentials,
      scopes: ['home:read', 'home:control'],
    });
  }

  async homeAssistant(userId: string): Promise<HomeAssistantClient> {
    const { credentials } = await this.load(
      userId,
      'home_assistant',
      HomeAssistantCredentialsSchema,
    );
    return this.homeAssistantClient(credentials);
  }

  // Custom API ----------------------------------------------------------------------------------------------

  async connectHttpApi(
    userId: string,
    input: z.output<typeof ConnectHttpApiRequestSchema>,
  ): Promise<void> {
    const baseUrl = this.assertSecure(input.baseUrl);
    if (/^(host|content-length|connection|cookie)$/i.test(input.headerName)) {
      throw new AppError('validation_error', 'Questa intestazione non si può impostare');
    }
    if (/[\r\n]/.test(input.headerValue)) {
      throw new AppError('validation_error', "Il valore dell'intestazione non è valido");
    }
    const credentials: HttpApiCredentials = {
      baseUrl,
      headerName: input.headerName,
      headerValue: input.headerValue,
    };
    // Any answer proves that the address exists. What it returns depends on the service.
    await this.options.fetcher.fetch(baseUrl, {
      method: 'GET',
      timeoutMs: 10_000,
      maxBytes: 1_000,
      allowPrivate: this.options.allowPrivate,
      sameOrigin: true,
    });
    await this.save(userId, 'http_api', {
      label: input.label,
      credentials,
      config: { description: input.description },
      scopes: ['http:call'],
    });
  }

  async httpApi(userId: string): Promise<{ client: HttpApiClient; label: string }> {
    const { row, credentials } = await this.load(userId, 'http_api', HttpApiCredentialsSchema);
    return {
      client: new HttpApiClient(this.options.fetcher, credentials, this.options.allowPrivate),
      label: row.account_label ?? 'API',
    };
  }

  /** What the user wrote about the service, so that agents know how to call it. */
  async describeHttpApi(userId: string): Promise<string | null> {
    const { rows } = await this.options.db.query<{ label: string; description: string | null }>(
      `select account_label as label, config ->> 'description' as description from integrations
       where user_id = $1 and provider = 'http_api' and status = 'connected'`,
      [userId],
    );
    const row = rows[0];
    return row ? `${row.label}. ${row.description ?? ''}`.trim() : null;
  }

  // Phone -----------------------------------------------------------------------------------------------------

  async connectDevice(userId: string, deviceName: string, scopes: Scope[]): Promise<void> {
    if (scopes.some((scope) => !this.options.permissions.isProviderScope(scope, 'device'))) {
      throw new AppError('validation_error', 'Autorizzazioni non valide per il telefono');
    }
    await this.save(userId, 'device', { label: deviceName, credentials: null, scopes });
  }

  // Computers -------------------------------------------------------------------------------------------------

  /** Another computer finds the permissions as they are: they are given once, to all of them. */
  async connectComputer(userId: string, name: string, tx: Transaction): Promise<void> {
    const { rowCount } = await tx.query(
      `select 1 from integrations where user_id = $1 and provider = 'computer'`,
      [userId],
    );
    if (rowCount > 0) return;
    const scopes = scopesOf('computer').map(({ scope }) => scope);
    await this.save(userId, 'computer', { label: name, credentials: null, scopes }, tx);
  }
}
