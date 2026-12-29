import { AppError, mergeSources, truncate } from '@jarvis/shared';
import { NO_CITATIONS, type Source } from '@jarvis/types';
import { z } from 'zod';
import { describeSite } from '../core/language';
import { formatLocal } from '../core/time';
import { say, tool } from './define';

const PAGE_CHARS = 24_000;
/** Of the searches already made: enough to go on from there. */
const PAST_SEARCHES = 6;
const PAST_ANSWER_CHARS = 2_000;
const DAY_MS = 86_400_000;

/** So that the model can weigh what each page says. */
const describe = (url: string) =>
  describeSite(url, 'it') || 'sito non noto: valuta chi lo scrive e perché';

const citing = (sources: readonly Source[]) => ({ ...NO_CITATIONS, sources: [...sources] });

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
    forAnyone: true,
    scopes: ['web:read'],
    untrustedOutput: true,
    timeoutMs: 90_000,
    summarize: ({ query }, locale) =>
      say(locale, `Cercare sul web "${query}"`, `Search the web for "${query}"`),
    execute: async (
      { query, maxResults },
      { services, userId, conversationId, locale, signal },
    ) => {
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
      const sources = mergeSources(
        results.map(({ url, title }) => ({ url, title: truncate(title, 300), read: false })),
      );
      if (answer || sources.length > 0) {
        const { memoryEnabled } = await services.users.settings(userId);
        if (memoryEnabled) {
          await services.searches.add(userId, {
            query,
            answer: answer ?? '',
            sources,
            conversationId,
          });
        }
      }
      return {
        content: {
          answer,
          results: results.map((result) => ({ ...result, site: describe(result.url) })),
        },
        source: 'ricerca web',
        citations: citing(sources),
      };
    },
  }),

  tool({
    name: 'web_history',
    title: { it: 'Rileggi le ricerche fatte', en: 'Look at past searches' },
    description:
      "Ritrova le ricerche sul web già fatte per l'utente, dalla più recente, con ciò che si era trovato e le pagine. Senza parole elenca le ultime. Per ciò che può essere cambiato cerca di nuovo.",
    input: z.object({
      query: z.string().max(200).optional().describe('Parole da cercare'),
      days: z.number().int().min(1).max(3_650).optional().describe('Solo gli ultimi giorni'),
    }),
    risk: 'read_internal',
    untrustedOutput: true,
    summarize: ({ query }, locale) =>
      query
        ? say(
            locale,
            `Rileggo le ricerche fatte: ${query}`,
            `Looking at the past searches: ${query}`,
          )
        : say(locale, 'Rileggo le ultime ricerche', 'Looking at the last searches'),
    execute: async ({ query, days }, { services, userId, timezone, now }) => {
      const { items } = await services.searches.list(userId, {
        search: query,
        since: days ? new Date(now.getTime() - days * DAY_MS) : undefined,
        limit: PAST_SEARCHES,
      });
      return {
        content: items.map((search) => ({
          when: formatLocal(new Date(search.createdAt), timezone),
          query: search.query,
          answer: truncate(search.answer, PAST_ANSWER_CHARS),
          pages: search.sources.map(({ url, title }) => ({ url, title })),
        })),
        source: 'ricerche già fatte',
        citations: citing(items.flatMap((search) => search.sources)),
      };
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
    forAnyone: true,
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
          site: describe(response.url),
          title,
          text:
            text.slice(offset, end) ||
            'La pagina non contiene testo leggibile: forse richiede JavaScript o un accesso.',
          nextOffset: end < text.length ? end : undefined,
        },
        source: response.url,
        citations: citing([{ url: response.url, title: truncate(title ?? '', 300), read: true }]),
      };
    },
  }),
];
