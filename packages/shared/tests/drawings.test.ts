import { describe, expect, it } from 'vitest';
import { drawingsAsTables, offersIn, plainText, type TableWords } from '../src';

const WORDS: TableWords = {
  label: 'Voce',
  value: 'Valore',
  shop: 'Negozio',
  price: 'Prezzo',
  shipping: 'Spedizione',
  total: 'Totale',
  notes: 'Note',
  free: 'gratuita',
  unknown: 'non indicata',
};
const block = (language: string, content: unknown) =>
  ['```' + language, typeof content === 'string' ? content : JSON.stringify(content), '```'].join(
    '\n',
  );
const OFFERS = {
  product: 'Lavatrice',
  currency: 'EUR',
  offers: [
    { shop: 'Uno | [due]', price: 1299, shipping: 0, url: 'https://a.it/1', note: 'Usato' },
    { shop: 'Tre', price: 1199.5, url: 'https://b.it/2' },
  ],
};
const CHART = {
  type: 'bar',
  title: 'Spese',
  unit: '€',
  labels: ['Casa', 'Auto'],
  series: [{ values: [1800.5, null] }],
};
/** Which spaces a number is written with depends on the machine. */
const tables = (text: string) =>
  drawingsAsTables(text, WORDS, 'it').replace(/[\u00a0\u202f]/g, ' ');

describe('drawings', () => {
  it('become tables where they cannot be drawn', () => {
    expect(tables(`Prima\n${block('offers', OFFERS)}\nDopo`)).toBe(
      [
        'Prima',
        '**Lavatrice**',
        '',
        '| Negozio | Prezzo | Spedizione | Totale | Note |',
        '| --- | --- | --- | --- | --- |',
        '| [Tre](https://b.it/2) | 1199,50 € | non indicata | 1199,50 € |  |',
        '| [Uno \\| due](https://a.it/1) | 1299,00 € | gratuita | 1299,00 € | Usato |',
        'Dopo',
      ].join('\n'),
    );
    expect(tables(block('chart', CHART))).toBe(
      [
        '**Spese**',
        '',
        '| Voce | Valore |',
        '| --- | --- |',
        '| Casa | 1800,5 € |',
        '| Auto |  |',
      ].join('\n'),
    );
  });

  it('stay as they are when they cannot be read, like every other block', () => {
    for (const text of [
      block('offers', '{"product":'),
      block('chart', '{}'),
      block('js', '```chart'),
      '```offers\n{"product":"a"',
      '~~~chart\n```\n~~~',
      'Niente da disegnare',
    ]) {
      expect(tables(text), text).toBe(text);
    }
  });

  it('are found among the rest, and are not words to be read', () => {
    const text = `Ecco:\n${block('offers', OFFERS)}\n${block('chart', CHART)}\n${block('js', 'a')}`;
    expect(offersIn(text).map(({ product, offers }) => [product, offers.length])).toEqual([
      ['Lavatrice', 2],
    ]);
    expect(plainText(text)).toBe('Ecco: a');
  });
});
