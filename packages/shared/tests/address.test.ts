import { describe, expect, it } from 'vitest';
import { addressFor, genderIn } from '../src';

describe('what JARVIS calls somebody', () => {
  it('is a title in the language he is speaking', () => {
    expect(addressFor('signore', 'Luca Bianchi', 'it')).toBe('signore');
    expect(addressFor('Signore ', 'Luca Bianchi', 'en')).toBe('sir');
    expect(addressFor('madam', 'Anna Rossi', 'it')).toBe('signora');
  });

  it('is any other name as it was written, or the first name', () => {
    expect(addressFor(' Capitano ', 'Luca Bianchi', 'en')).toBe('Capitano');
    expect(addressFor('', '  Luca   Bianchi', 'it')).toBe('Luca');
    expect(addressFor('  ', 'Luca', 'it')).toBe('Luca');
    expect(addressFor('', '', 'it')).toBe('');
  });

  it('says whether it is a man or a woman only when it is a title', () => {
    expect(['Signore', 'sir', 'SIGNORA', 'madam', 'capo', ''].map(genderIn)).toEqual([
      'male',
      'male',
      'female',
      'female',
      null,
      null,
    ]);
  });
});
