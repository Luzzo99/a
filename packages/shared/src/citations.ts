import { NO_CITATIONS, type Citations, type Source } from '@jarvis/types';
import { offersIn } from './drawings';
import { addressKey, homeKey, isKnownHome } from './sites';
import { extractUrls } from './text';

/** More than these nobody would read. */
const MAX_SOURCES = 12;

/** Without repetitions. A page found twice keeps what is known better of it. */
export function mergeSources(...lists: (readonly Source[])[]): Source[] {
  const merged = new Map<string, Source>();
  for (const source of lists.flat()) {
    const key = addressKey(source.url);
    if (key === null) continue;
    const known = merged.get(key);
    if (known) {
      known.read ||= source.read;
      known.title ||= source.title;
    } else {
      merged.set(key, { ...source });
    }
  }
  return [...merged.values()];
}

export function mergeCitations(...all: readonly Citations[]): Citations {
  return {
    sources: mergeSources(...all.map(({ sources }) => sources)),
    unverifiedLinks: [...new Set(all.flatMap(({ unverifiedLinks }) => unverifiedLinks))],
    unverifiedPrices: [...new Set(all.flatMap(({ unverifiedPrices }) => unverifiedPrices))],
  };
}

/** Addresses as they are written in the blocks for the app too, where a slash can be escaped. */
const linksIn = (text: string) => extractUrls(text.replaceAll('\\/', '/'));

const NUMBER = /\d(?:[\d.,'’\u00a0\u202f]*\d)?/g;
/** Hours, dates and identifiers: what is written in them is the price of nothing. */
const NO_PRICE =
  /\d{1,2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;

/** `1.299,00`, `1,299.00` and `1299` are one number: only one or two digits at the end are decimals. */
function numberOf(written: string): number {
  const decimals = /[.,](\d{1,2})$/.exec(written)?.[1];
  const whole = decimals ? written.slice(0, -decimals.length) : written;
  return Number(`${whole.replace(/\D/g, '')}.${decimals ?? 0}`);
}

/**
 * What a text rests on, given everything that was seen before writing it. `earlier` is what is known
 * of the texts it comes from: what was in doubt there stays so, because repeating something does not
 * make it true. An address can also be in what is `remembered`, while a shop's price cannot.
 */
export function citationsOf(
  text: string,
  seen: readonly string[],
  earlier: Citations = NO_CITATIONS,
  remembered = '',
): Citations {
  const links = linksIn(text);
  const mentioned = new Map(links.map((url, index) => [addressKey(url), index]));
  const known = new Set<string | null>();
  const read = [...seen, remembered].flatMap(linksIn);
  for (const url of [...read, ...earlier.sources.map(({ url }) => url)]) {
    known.add(addressKey(url));
    known.add(homeKey(url));
  }
  const found = new Set(earlier.sources.map(({ url }) => addressKey(url)));
  const doubted = new Set(earlier.unverifiedLinks.map(addressKey));
  const isDoubtful = (url: string) => {
    const key = addressKey(url);
    if (key === null || found.has(key)) return false;
    return doubted.has(key) || !(known.has(key) || isKnownHome(url));
  };

  // A text that says where each thing comes from does not rest on all that was found.
  const used = earlier.sources.filter(({ url, read }) => read || mentioned.has(addressKey(url)));
  const place = ({ url, read }: Source) =>
    mentioned.get(addressKey(url)) ?? mentioned.size + (read ? 0 : 1);

  return {
    sources: (used.length > 0 ? used : [...earlier.sources])
      .sort((a, b) => place(a) - place(b))
      .slice(0, MAX_SOURCES),
    unverifiedLinks: links.filter(isDoubtful),
    unverifiedPrices: doubtfulPrices(text, seen, earlier),
  };
}

function doubtfulPrices(text: string, seen: readonly string[], earlier: Citations): string[] {
  const offers = offersIn(text).flatMap((compared) => compared.offers);
  if (offers.length === 0) return [];
  const numbersIn = (part: string) => [...part.replace(NO_PRICE, ' ').matchAll(NUMBER)];
  const numbers = new Set(seen.flatMap(numbersIn).map(([written]) => numberOf(written)));
  const opened = new Set(
    earlier.sources.filter(({ read }) => read).map(({ url }) => addressKey(url)),
  );
  const doubted = new Set(earlier.unverifiedPrices.map(addressKey));
  const isDoubtful = ({ url, price, shipping }: (typeof offers)[number]) => {
    const key = addressKey(url);
    if (doubted.has(key) && !opened.has(key)) return true;
    return !numbers.has(price) || (shipping !== null && shipping > 0 && !numbers.has(shipping));
  };
  return [...new Set(offers.filter(isDoubtful).map(({ url }) => url))];
}
