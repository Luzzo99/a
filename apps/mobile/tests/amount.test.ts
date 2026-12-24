import { parseAmount } from '@/services/amount';

describe('an amount written by the user', () => {
  it.each([
    ['12', 1_200],
    ['12,5', 1_250],
    ['12.50', 1_250],
    ['1.234,56', 123_456],
    ['1,234.56', 123_456],
    ['1.234', 123_400],
    ['1.234.567', 123_456_700],
    [' 9,99 € ', 999],
    ['$20', 2_000],
    [',50', 50],
    ['100000000', 10_000_000_000],
  ])('%s', (text, cents) => {
    expect(parseAmount(text)).toBe(cents);
  });

  it.each(['', ' ', '0', '0,00', 'dieci', '-5', '12a', '1e3', '100000001', ',', '€'])(
    'refuses "%s"',
    (text) => {
      expect(parseAmount(text)).toBeNull();
    },
  );
});
