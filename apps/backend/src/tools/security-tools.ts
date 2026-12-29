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
      "Riassume la sicurezza dell'account JARVIS: secondo fattore, accessi sospetti, dispositivi connessi, comando di Siri, servizi collegati, permessi concessi, regole sugli strumenti, autonomia, e se JARVIS è bloccato.",
    input: z.object({}),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, "Controllo la sicurezza dell'account", 'Checking account security'),
    execute: async (_input, { services, userId, locale, timezone }) => {
      const [sessions, integrations, access, settings, secondFactor, known, failures, siri] =
        await Promise.all([
          services.auth.listSessions(userId, ''),
          services.integrations.list(userId, locale),
          services.permissions.snapshot(userId),
          services.users.settings(userId),
          services.secondFactor.stateOf(userId),
          services.auth.passwordKnown(userId),
          services.auth.failedSignIns(userId),
          services.siriCommands.get(userId),
        ]);
      return {
        content: {
          locked: access.locked,
          secondFactor: secondFactor.enabledAt
            ? { on: true, recoveryCodesLeft: secondFactor.recoveryCodes }
            : { on: false },
          somebodyKnewThePasswordButNotTheCode: known && {
            when: formatLocal(new Date(known.at), timezone),
            device: known.device,
          },
          failedSignInsOfTheWeek: failures,
          devicesSignInAgainAfterDays: settings.sessionDays,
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
          // It asks without the app, for whoever holds the iPhone.
          siriShortcut: siri && {
            lastUsed: siri.lastUsedAt && formatLocal(new Date(siri.lastUsedAt), timezone),
            mayTellEverything: siri.tellsAll,
          },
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
    name: 'security_stop',
    title: { it: 'Ferma tutto', en: 'Stop everything' },
    description:
      "Ferma subito tutto ciò che JARVIS sta facendo: altre risposte, obiettivi, lavori sui computer. Con lock lo blocca anche: da quel momento può solo parlare e leggere, finché l'utente non lo sblocca con la password. Usalo appena l'utente chiede di fermare tutto o di bloccarti, senza chiedere conferma.",
    input: z.object({
      lock: z
        .boolean()
        .describe(
          'true se chiede di bloccarti, o teme che qualcun altro ti stia usando. false se vuole solo fermare ciò che è in corso',
        ),
    }),
    risk: 'write_internal',
    brake: true,
    timeoutMs: 60_000,
    summarize: ({ lock }, locale) =>
      lock
        ? say(locale, 'Fermare tutto e bloccare JARVIS', 'Stop everything and lock JARVIS')
        : say(locale, 'Fermare tutto ciò che è in corso', 'Stop everything in progress'),
    execute: async ({ lock }, { services, userId, runId }) => {
      const asked = { by: 'agent', except: runId } as const;
      const { stopped } = lock
        ? await services.lock.lock(userId, asked)
        : { stopped: await services.activities.stopAll(userId, asked) };
      return { content: { stopped, locked: lock } };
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
    forAnyone: true,
    summarize: ({ url }, locale) =>
      say(locale, `Analizzo ${url} senza aprirlo`, `Inspecting ${url} without opening it`),
    execute: async ({ url }) => ({ content: inspectUrl(url) }),
  }),
];
