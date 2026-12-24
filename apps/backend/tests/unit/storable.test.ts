import { describe, expect, it } from 'vitest';
import { storableJson, storableText } from '../../src/core/storable';

const FAMILY = '👩‍👩‍👧 perché 🇮🇹';

describe('what the database can keep', () => {
  it('is all but the character zero and the halves of a character', () => {
    expect(storableText('a\0b\0')).toBe('ab');
    expect(storableText('a\ud800b\udc00')).toBe('a\ufffdb\ufffd');
    expect(storableText(FAMILY)).toBe(FAMILY);
  });

  it.each([
    ['a\0b', 'ab'],
    ['a\ud800b\udc00', 'a\ufffdb\ufffd'],
    [FAMILY, FAMILY],
    ['\\\0', '\\'],
    // Whoever writes about these characters is not using them.
    [String.raw`\u0000 \\u0000 \ud800`, String.raw`\u0000 \\u0000 \ud800`],
  ])('is the same inside JSON: %j', (before, after) => {
    const json = JSON.stringify({ [before]: [before] });
    expect(JSON.parse(storableJson(json))).toEqual({ [after]: [after] });
  });

  it('includes the characters written as two escapes', () => {
    expect(JSON.parse(storableJson(String.raw`"\ud83d\udc4d \uD83D\uDC4D"`))).toBe('👍 👍');
    expect(JSON.parse(storableJson(String.raw`"\uD83D \uDC4D"`))).toBe('\ufffd \ufffd');
  });
});
