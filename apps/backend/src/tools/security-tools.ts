import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { formatLocal } from '../core/time';
import { say, tool } from './define';
import { inspectUrl } from './url-inspection';

export const securityTools = [
  tool({
    name: 'security_overview',
    title: { it: "Stato di sicurezza dell'account", en: 'Account security status' },
    description:
      "Riassume la sicurezza dell'account JARVIS: dispositivi connessi, servizi collegati, permessi concessi, regole sugli strumenti e modalità di autonomia.",
    input: z.object({}),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, "Controllo la sicurezza dell'account", 'Checking account security'),
    execute: async (_input, { services, userId, locale, timezone }) => {
      const [sessions, integrations, access, settings] = await Promise.all([
        services.auth.listSessions(userId, ''),
        services.integrations.list(userId, locale),
        services.permissions.snapshot(userId),
        services.users.settings(userId),
      ]);
      return {
        content: {
          autonomyMode: settings.autonomyMode,
          biometricApprovals: settings.biometricApprovals,
          sessions: sessions.map((session) => ({
            id: session.id,
            device: session.deviceName,
            platform: session.platform,
            ip: session.ip,
            openedOn: formatLocal(new Date(session.createdAt), timezone),
            lastSeen: formatLocal(new Date(session.lastSeenAt), timezone),
          })),
          connectedServices: integrations
            .filter(({ status }) => status === 'connected' || status === 'error')
            .map(({ name, status, accountLabel, permissions }) => ({
              name,
              status,
              account: accountLabel,
              granted: permissions.filter(({ granted }) => granted).map(({ title }) => title),
            })),
          webBrowsing: access.scopes.has('web:read'),
          toolRules: Object.fromEntries(access.rules),
        },
      };
    },
  }),

  tool({
    name: 'security_activity',
    title: { it: 'Leggi il registro attività', en: 'Read the activity log' },
    description:
      'Legge il registro delle operazioni: accessi, modifiche ai permessi, azioni degli agenti, tentativi di manipolazione rilevati.',
    input: z.object({
      area: z
        .enum(['all', 'auth', 'tool', 'integration', 'security', 'approval'])
        .default('all')
        .describe('auth: accessi; tool: azioni degli agenti; security: minacce rilevate'),
      limit: z.number().int().min(1).max(60).default(30),
    }),
    risk: 'read_internal',
    // Titles of pages and messages end up in the descriptions of the actions.
    untrustedOutput: true,
    summarize: (_input, locale) =>
      say(locale, 'Leggo il registro attività', 'Reading the activity log'),
    execute: async ({ area, limit }, { services, userId, timezone }) => {
      const { items } = await services.audit.list(userId, {
        limit,
        ...(area === 'all' ? {} : { actionPrefix: `${area}.` }),
      });
      return {
        content: items.map((entry) => ({
          when: formatLocal(new Date(entry.createdAt), timezone),
          actor: entry.actor,
          action: entry.action,
          target: entry.target,
          outcome: entry.outcome,
        })),
        source: 'registro attività',
      };
    },
  }),

  tool({
    name: 'security_revoke_session',
    title: { it: 'Disconnetti un dispositivo', en: 'Sign out a device' },
    description:
      "Disconnette un dispositivo dall'account JARVIS. Id e nome vengono da security_overview.",
    input: z.object({ id: z.uuid(), device: z.string().min(1).max(80) }),
    risk: 'sensitive',
    summarize: ({ device }, locale) =>
      say(locale, `Disconnettere il dispositivo "${device}"`, `Sign out the device "${device}"`),
    execute: async ({ id, device }, { services, userId }) => {
      const sessions = await services.auth.listSessions(userId, '');
      if (!sessions.some((session) => session.id === id && session.deviceName === device)) {
        throw new AppError('not_found', 'Nessun dispositivo connesso ha questo id e questo nome');
      }
      await services.auth.revokeSession(userId, id, { ip: null }, 'agent');
      return { content: { signedOut: device } };
    },
  }),

  tool({
    name: 'security_check_url',
    title: { it: 'Analizza un link', en: 'Inspect a link' },
    description:
      "Analizza un indirizzo senza aprirlo e segnala gli indizi tipici delle truffe. L'assenza di indizi non garantisce che il sito sia sicuro.",
    input: z.object({ url: z.string().min(3).max(2_000) }),
    risk: 'read_internal',
    summarize: ({ url }, locale) =>
      say(locale, `Analizzo ${url} senza aprirlo`, `Inspecting ${url} without opening it`),
    execute: async ({ url }) => ({ content: inspectUrl(url) }),
  }),
];
