import {
  AppError,
  drawingsAsTables,
  markdownLink,
  plainText,
  siteOf,
  truncate,
} from '@jarvis/shared';
import { NO_CITATIONS, type AnswerReference, type Citations, type Locale } from '@jarvis/types';
import { describeSite, say } from '../core/language';
import type { Database } from '../database/client';
import type { UserRow } from '../database/users';

export interface Answer {
  content: string;
  citations: Citations;
  /** What it answers to. */
  request: string;
  createdAt: Date;
}

/** What JARVIS has written and the user points at: a message, or the result of a goal. */
export class AnswerService {
  constructor(private readonly db: Database) {}

  async get(userId: string, { kind, id }: AnswerReference): Promise<Answer> {
    const { rows } = await this.db.query<{
      content: string;
      citations: Citations | null;
      request: string | null;
      created_at: Date;
    }>(
      kind === 'message'
        ? `select m.content, m.citations, m.created_at, coalesce((
             select asked.content from messages asked
             where asked.conversation_id = m.conversation_id and asked.role = 'user'
               and asked.seq < m.seq order by asked.seq desc limit 1
           ), c.title) as request
           from messages m join conversations c on c.id = m.conversation_id
           where m.id = $1 and m.user_id = $2 and m.role = 'assistant'`
        : `select result as content, citations, coalesce(finished_at, created_at) as created_at,
             objective as request
           from goals where id = $1 and user_id = $2 and result is not null`,
      [id, userId],
    );
    const row = rows[0];
    if (!row) throw new AppError('not_found', 'Risposta non trovata');
    return {
      content: row.content,
      citations: row.citations ?? NO_CITATIONS,
      request: row.request ?? '',
      createdAt: row.created_at,
    };
  }

  /** A document that says everything by itself: also when it was written, and from what. */
  async asDocument(
    user: Pick<UserRow, 'id' | 'locale' | 'timezone'>,
    reference: AnswerReference,
  ): Promise<{ name: string; content: string }> {
    const { locale, timezone } = user;
    const { content, citations, request, createdAt } = await this.get(user.id, reference);
    const [, heading, rest] = /^\s*#{1,3} +([^\n]+)\n?([^]*)$/.exec(content) ?? [];
    const title = truncate(plainText(heading ?? request) || 'JARVIS', 90);
    const day = new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', {
      dateStyle: 'long',
      timeZone: timezone,
    }).format(createdAt);
    return {
      name: `${title}.md`,
      content: [
        `# ${title}`,
        drawingsAsTables(rest ?? content, tableWords(locale), locale).trim(),
        describeSources(citations, locale),
        describeDoubts(citations, locale),
        say(
          locale,
          `*Scritto da JARVIS, un’intelligenza artificiale, il ${day}.*`,
          `*Written by JARVIS, an artificial intelligence, on ${day}.*`,
        ),
      ]
        .filter(Boolean)
        .join('\n\n'),
    };
  }
}

function tableWords(locale: Locale) {
  return {
    label: say(locale, 'Voce', 'Item'),
    value: say(locale, 'Valore', 'Value'),
    shop: say(locale, 'Negozio', 'Shop'),
    price: say(locale, 'Prezzo', 'Price'),
    shipping: say(locale, 'Spedizione', 'Shipping'),
    total: say(locale, 'Totale', 'Total'),
    notes: say(locale, 'Note', 'Notes'),
    free: say(locale, 'gratuita', 'free'),
    unknown: say(locale, 'non indicata', 'not stated'),
  };
}

function describeSources({ sources }: Citations, locale: Locale): string {
  if (sources.length === 0) return '';
  const lines = sources.map(({ url, title, read }, index) => {
    const details = [
      title ? siteOf(url) : '',
      describeSite(url, locale),
      read ? say(locale, 'letta da JARVIS', 'read by JARVIS') : '',
    ].filter(Boolean);
    const link = markdownLink(title || siteOf(url), url);
    return `${index + 1}. ${[link, ...details].join(' · ')}`;
  });
  return `## ${say(locale, 'Fonti', 'Sources')}\n\n${lines.join('\n')}`;
}

function describeDoubts(citations: Citations, locale: Locale): string {
  const list = (urls: string[]) => urls.map((url) => `- ${url}`).join('\n');
  const { unverifiedLinks: links, unverifiedPrices: prices } = citations;
  return [
    links.length > 0 &&
      say(
        locale,
        'Indirizzi da verificare, perché JARVIS non li ha trovati in nessuna pagina:',
        'Addresses to be checked, because JARVIS found them in no page:',
      ),
    list(links),
    prices.length > 0 &&
      say(
        locale,
        'Prezzi da verificare, perché non sono in ciò che JARVIS ha letto:',
        'Prices to be checked, because they are not in what JARVIS read:',
      ),
    list(prices),
  ]
    .filter(Boolean)
    .join('\n\n');
}
