import { AppError } from '@jarvis/shared';
import { z } from 'zod';
import { say, tool } from './define';

const PAGE_CHARS = 24_000;

export const webTools = [
  tool({
    name: 'web_search',
    title: { it: 'Cerca sul web', en: 'Search the web' },
    description:
      'Cerca informazioni aggiornate sul web e restituisce una sintesi con le fonti. Per approfondire apri le fonti con web_fetch.',
    input: z.object({
      query: z.string().min(2).max(300),
      maxResults: z.number().int().min(1).max(10).default(6),
    }),
    risk: 'read_external',
    scopes: ['web:read'],
    untrustedOutput: true,
    timeoutMs: 90_000,
    summarize: ({ query }, locale) =>
      say(locale, `Cercare sul web "${query}"`, `Search the web for "${query}"`),
    execute: async ({ query, maxResults }, { services, userId, locale, signal }) => {
      if (!services.webSearch) {
        throw new AppError(
          'ai_not_configured',
          'Su questo server la ricerca web non è disponibile',
        );
      }
      const { answer, results, usage } = await services.webSearch.search({
        query,
        maxResults,
        locale,
        signal,
      });
      await services.usage.recordTokens(userId, usage);
      return { content: { answer, results }, source: 'ricerca web' };
    },
  }),

  tool({
    name: 'web_fetch',
    title: { it: 'Leggi una pagina web', en: 'Read a web page' },
    description:
      'Legge il testo di una pagina web o di un PDF pubblico. Se la risposta indica nextOffset, richiama con quell’offset per leggere il seguito.',
    input: z.object({
      url: z.string().min(8).max(2_000).describe('Indirizzo completo, http o https'),
      offset: z.number().int().min(0).default(0),
    }),
    risk: 'read_external',
    scopes: ['web:read'],
    untrustedOutput: true,
    timeoutMs: 60_000,
    urls: ({ url }) => [url],
    summarize: ({ url }, locale) => say(locale, `Aprire ${url}`, `Open ${url}`),
    execute: async ({ url, offset }, { services, locale, signal }) => {
      const response = await services.fetcher.fetch(url, {
        headers: {
          accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json',
          'accept-language': locale === 'it' ? 'it,en;q=0.7' : 'en,it;q=0.7',
        },
        maxBytes: 5_000_000,
        signal,
      });
      if (response.status >= 400) {
        throw new AppError(
          'integration_error',
          `La pagina ha risposto con un errore (${response.status})`,
          { retryable: response.status >= 500 },
        );
      }
      const type = response.headers['content-type'] ?? '';
      let title: string | null = null;
      let text: string;
      if (response.body.subarray(0, 5).toString('latin1') === '%PDF-') {
        if (response.truncated) throw new AppError('payload_too_large', 'Il PDF supera i 5 MB');
        ({ text } = await services.isolated.extractText('pdf', response.body, { signal }));
      } else if (
        /html/i.test(type) ||
        /^\s*<(?:!doctype|html)/i.test(response.text().slice(0, 200))
      ) {
        ({ title, text } = await services.isolated.extractText(
          'html',
          Buffer.from(response.text()),
          { baseUrl: response.url, signal },
        ));
      } else if (/^text\/|json|xml/i.test(type)) {
        text = response.text();
      } else {
        throw new AppError(
          'unsupported_media_type',
          `Contenuto non leggibile come testo (${type || 'tipo sconosciuto'})`,
        );
      }
      const end = offset + PAGE_CHARS;
      return {
        content: {
          url: response.url,
          title,
          text:
            text.slice(offset, end) ||
            'La pagina non contiene testo leggibile: forse richiede JavaScript o un accesso.',
          nextOffset: end < text.length ? end : undefined,
        },
        source: response.url,
      };
    },
  }),
];
