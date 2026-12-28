import { costOf, parseChart, parseOffers, type Locale, type Offers } from '@jarvis/types';

const FENCE = /^ {0,3}(```|~~~)[ \t]*(\w*)/;

/** Blocks of code that the app draws: what is written in them is for the app, and not for who reads. */
const DRAWN: ReadonlySet<string> = new Set(['chart', 'offers']);

/** Puts something else in the place of each drawing, or leaves it there when `write` returns null. */
function replaceDrawings(
  markdown: string,
  write: (language: string, code: string) => string | null,
): string {
  const lines: string[] = [];
  let fence: string | null = null;
  let drawing: { language: string; lines: string[] } | null = null;
  const close = (end: string[]) => {
    if (!drawing) return;
    const [beginning, ...code] = drawing.lines;
    const text = write(drawing.language, code.join('\n'));
    lines.push(...(text === null ? [beginning as string, ...code, ...end] : [text]));
    drawing = null;
  };
  for (const line of markdown.split('\n')) {
    const [, sign, language = ''] = FENCE.exec(line) ?? [];
    if (!fence && sign) {
      fence = sign;
      if (DRAWN.has(language)) drawing = { language, lines: [] };
    } else if (fence && sign === fence) {
      fence = null;
      if (drawing) {
        close([line]);
        continue;
      }
    }
    (drawing?.lines ?? lines).push(line);
  }
  // The answer is still being written, or was interrupted.
  close([]);
  return lines.join('\n');
}

export function withoutDrawings(markdown: string): string {
  return replaceDrawings(markdown, () => '');
}

/** The comparisons of prices in a text. */
export function offersIn(markdown: string): Offers[] {
  const found: Offers[] = [];
  replaceDrawings(markdown, (language, code) => {
    const offers = language === 'offers' ? parseOffers(code) : null;
    if (offers) found.push(offers);
    return null;
  });
  return found;
}

/** The titles of the tables, in the language of who reads. */
export interface TableWords {
  label: string;
  value: string;
  shop: string;
  price: string;
  shipping: string;
  total: string;
  notes: string;
  /** Instead of a cost that the shop does not ask, or does not tell. */
  free: string;
  unknown: string;
}

/** A link whose text and address come from others. */
export function markdownLink(text: string, url: string): string {
  const label = text.replace(/[[\]\\\s]+/g, ' ').trim();
  try {
    // An address with a bracket in it would end there.
    const address = /[()\s<>]/.test(url) ? `<${new URL(url).href}>` : url;
    return `[${label || url}](${address})`;
  } catch {
    return label || url;
  }
}

const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim();

function table(titles: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [line(titles), line(titles.map(() => '---')), ...rows.map(line)].join('\n');
}

/** Charts and prices written as tables, for the places where the app does not draw them. */
export function drawingsAsTables(markdown: string, words: TableWords, locale: Locale): string {
  const written = (value: number, options?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 6, ...options }).format(value);

  return replaceDrawings(markdown, (language, code) => {
    if (language === 'chart') {
      const chart = parseChart(code);
      if (!chart) return null;
      const { title, unit, labels, series } = chart;
      const rows = labels.map((label, index) => [
        label,
        ...series.map(({ values }) => {
          const value = values[index];
          return value == null ? '' : `${written(value)}${unit && ` ${unit}`}`;
        }),
      ]);
      const titles = [words.label, ...series.map(({ name }) => name || words.value)];
      return `${title && `**${title}**\n\n`}${table(titles, rows)}`;
    }
    const compared = parseOffers(code);
    if (!compared) return null;
    const { product, currency, offers } = compared;
    const money = (value: number) =>
      written(value, { style: 'currency', currency, maximumFractionDigits: 2 });
    const noted = offers.some(({ note }) => note);
    const rows = offers.map((offer) => [
      markdownLink(offer.shop, offer.url),
      money(offer.price),
      offer.shipping === null ? words.unknown : offer.shipping ? money(offer.shipping) : words.free,
      money(costOf(offer)),
      ...(noted ? [offer.note] : []),
    ]);
    const titles = [words.shop, words.price, words.shipping, words.total];
    return `**${product}**\n\n${table(noted ? [...titles, words.notes] : titles, rows)}`;
  });
}
