import { truncate } from '@jarvis/shared';
import type { Citations } from '@jarvis/types';

const some = (urls: readonly string[]) =>
  urls
    .slice(0, 10)
    .map((url) => truncate(url, 300))
    .join(' ');

/** Told to the model that uses or checks a text: what in it comes from nothing that was read. */
export function describeDoubts(citations: Citations | null): string {
  const { unverifiedLinks = [], unverifiedPrices = [] } = citations ?? {};
  return [
    unverifiedLinks.length > 0
      ? `questi indirizzi non compaiono in nessuna pagina letta e potrebbero non esistere: ${some(unverifiedLinks)} .`
      : '',
    unverifiedPrices.length > 0
      ? `i prezzi indicati per queste pagine non compaiono in nulla di ciò che è stato letto: ${some(unverifiedPrices)} .`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}
