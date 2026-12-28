import { NO_CITATIONS, type Citations, type Source } from '@jarvis/types';
import { describe, expect, it } from 'vitest';
import { citationsOf, mergeCitations, mergeSources } from '../src';
import { workOf } from './work';

const page = (url: string, title = '', read = false): Source => ({ url, title, read });
const known = (change: Partial<Citations>): Citations => ({ ...NO_CITATIONS, ...change });

describe('sources', () => {
  it('found more than once are one, with what is known better', () => {
    expect(
      mergeSources(
        [page('https://www.ansa.it/a'), page('javascript:alert(1)', 'No')],
        [page('https://ansa.it/a?utm_source=openai', 'Notizia', true), page('https://b.it', 'B')],
      ),
    ).toEqual([page('https://www.ansa.it/a', 'Notizia', true), page('https://b.it', 'B')]);
    expect(
      mergeCitations(
        known({ sources: [page('https://a.it')], unverifiedLinks: ['https://x.it'] }),
        known({ sources: [page('https://a.it/')], unverifiedLinks: ['https://x.it'] }),
      ),
    ).toEqual(known({ sources: [page('https://a.it')], unverifiedLinks: ['https://x.it'] }));
  });

  it('are those that the text mentions, in its order, and those that were read', () => {
    const [found, read, second, first] = [
      page('https://found.it'),
      page('https://read.it', '', true),
      page('https://second.it/x'),
      page('https://first.it', '', true),
    ];
    const sources = [found, read, second, first];
    const text = 'Lo dice [uno](https://first.it/) e lo conferma «https://second.it/x».';
    expect(citationsOf(text, [], known({ sources })).sources).toEqual([first, second, read]);
  });

  it('are all when the text does not say where each thing comes from', () => {
    const sources = Array.from({ length: 15 }, (_, index) => page(`https://a.it/${index}`));
    expect(citationsOf('Domani piove.', [], known({ sources })).sources).toEqual(
      sources.slice(0, 12),
    );
  });
});

describe('addresses in a text', () => {
  const links = (text: string, seen: string[], earlier?: Citations) =>
    citationsOf(text, seen, earlier).unverifiedLinks;

  it('are in doubt when nobody has mentioned them', () => {
    const read = 'Vedi {"url":"https://www.a.it/pensioni?utm_source=x"} e https://b.it/c.';
    expect(links('[Uno](https://a.it/pensioni), **https://b.it/c**!', [read])).toEqual([]);
    // The first page of a site that was seen exists too. Its other pages, maybe.
    expect(links('https://www.a.it e https://www.a.it/bonus', [read])).toEqual([
      'https://www.a.it/bonus',
    ]);
    expect(links('{"url":"https:\\/\\/shop.example.it\\/1"}', [read])).toEqual([
      'https://shop.example.it/1',
    ]);
    expect(links('Il sito è https://www.inps.it', [])).toEqual([]);
    expect(links('Nessun indirizzo', [])).toEqual([]);
  });

  it('stay in doubt when they are only repeated', () => {
    const doubt = known({ unverifiedLinks: ['https://a.it/x'] });
    expect(links('https://a.it/x/', ['Ho trovato https://a.it/x'], doubt)).toEqual([
      'https://a.it/x/',
    ]);
    // Until somebody finds them.
    const found = known({ ...doubt, sources: [page('https://www.a.it/x')] });
    expect(links('https://a.it/x/', [], found)).toEqual([]);
  });
});

describe('prices in a text', () => {
  const comparison = (...offers: [url: string, price: number, shipping?: number | null][]) =>
    [
      'Ecco i prezzi:',
      '```offers',
      JSON.stringify({
        product: 'Lavatrice',
        currency: 'EUR',
        offers: offers.map(([url, price, shipping = null]) => ({
          shop: 'Uno',
          price,
          shipping,
          url,
        })),
      }),
      '```',
    ].join('\n');
  const prices = (text: string, seen: string[], earlier?: Citations) =>
    citationsOf(text, seen, earlier).unverifiedPrices;

  it('are in doubt when nothing that was read contains them', () => {
    const seen = ['Costa 1.299,00 € invece di 1,499.50 €', "CHF 1'050.–", '{"price":549}', '19.9'];
    const text = comparison(
      ['https://a.it/1', 1299],
      ['https://a.it/2', 1499.5],
      ['https://a.it/3', 1050],
      ['https://a.it/4', 549],
      ['https://a.it/5', 19.9, 0],
      ['https://a.it/6', 1299.99],
      ['https://a.it/7', 549, 12],
      ['https://a.it/8', 299],
    );
    expect(prices(text, seen).toSorted()).toEqual([
      'https://a.it/6',
      'https://a.it/7',
      'https://a.it/8',
    ]);
  });

  it('stay in doubt until their page is opened', () => {
    const text = comparison(['https://a.it/1', 100]);
    const doubt = known({ unverifiedPrices: ['https://a.it/1'] });
    expect(prices(text, [text], doubt)).toEqual(['https://a.it/1']);
    const opened = known({ ...doubt, sources: [page('https://a.it/1', '', true)] });
    expect(prices(text, ['Prezzo: 100 €'], opened)).toEqual([]);
    expect(prices(text, ['Prezzo: 120 €'], opened)).toEqual(['https://a.it/1']);
  });

  it('are not proved by an hour, a date, an identifier or what is remembered', () => {
    const text = comparison(['https://a.it/1', 59]);
    const id = '7b1f0a59-0059-4059-8059-0a0a0a0a0a59';
    for (const seen of ['Sono le 18:59', 'Alle 9:07:59', '2059-01-02', 'il 3/12/59', id])
      expect(prices(text, [seen]), seen).toEqual(['https://a.it/1']);
    expect(citationsOf(text, [], NO_CITATIONS, 'Budget: 59 €')).toMatchObject({
      unverifiedLinks: ['https://a.it/1'],
      unverifiedPrices: ['https://a.it/1'],
    });
    const { unverifiedLinks } = citationsOf(text, [], NO_CITATIONS, 'Il sito: https://a.it/1');
    expect(unverifiedLinks).toEqual([]);
    // A range is made of prices.
    expect(prices(text, ['Da 49-59 €'])).toEqual([]);
  });

  it('are looked for only in a comparison that can be shown', () => {
    expect(prices('La lavatrice costa 300 €', [])).toEqual([]);
    expect(prices('```offers\n{"product":', [])).toEqual([]);
  });
});

it('hostile texts take no time', () => {
  for (const piece of [
    '?a=1&',
    'https://x.it/(',
    '1.',
    "1'",
    '1,,,,',
    '```offers\n',
    '[a](',
    '*',
  ]) {
    const text = `https://a.it/${piece.repeat(100_000 / piece.length)}`;
    const work = workOf(() => {
      citationsOf(text, [text], known({ sources: [page('https://a.it')] }));
      citationsOf(
        `\`\`\`offers\n{"product":"a","currency":"EUR","offers":[{"shop":"a","price":1,"url":"https://a.it"}]}\n\`\`\``,
        [text],
      );
    });
    expect(work, piece).toBeLessThan(500);
  }
});
