import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { say, tool } from './define';

export const httpApiTools = [
  tool({
    name: 'http_api_call',
    title: { it: "Chiama l'API collegata", en: 'Call the connected API' },
    description:
      "Invia una richiesta al servizio esterno collegato dall'utente, descritto nelle istruzioni. Le richieste diverse da GET chiedono sempre conferma.",
    input: z.object({
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z
        .string()
        .max(1_000)
        .describe(
          'Percorso relativo all’indirizzo base, con eventuali parametri: ordini?stato=aperto',
        ),
      body: z.string().max(20_000).optional().describe('Corpo JSON della richiesta'),
    }),
    risk: 'sensitive',
    riskOf: ({ method }) => (method === 'GET' ? 'read_external' : 'sensitive'),
    provider: 'http_api',
    scopes: ['http:call'],
    untrustedOutput: true,
    summarize: ({ method, path }, locale) =>
      say(locale, `Chiamare l'API: ${method} ${path}`, `Call the API: ${method} ${path}`),
    execute: async (input, { services, userId, signal }) => {
      if (input.body !== undefined) {
        try {
          JSON.parse(input.body);
        } catch {
          throw new AppError('validation_error', 'Il corpo della richiesta non è JSON valido');
        }
      }
      const { client, label } = await services.integrations.httpApi(userId);
      const response = await client.call(input, signal);
      return {
        content: {
          status: response.status,
          body: response.text(),
          truncated: response.truncated || undefined,
        },
        source: label,
      };
    },
  }),
];
