import { describe, expect, it } from 'vitest';
import { qrCode } from '../../src/core/qr';

/** Two rows in each letter, as they are seen: true where it is white. */
function cells(code: string): boolean[][] {
  return code.split('\n').flatMap((line) => {
    const letters = [...line];
    return [
      letters.map((letter) => letter === '█' || letter === '▀'),
      letters.map((letter) => letter === '█' || letter === '▄'),
    ];
  });
}

describe('the code to frame with the phone', () => {
  it('has the three corners that a camera looks for, with white all around', () => {
    const rows = cells(qrCode('https://msi.tail1234.ts.net'));
    const width = rows[0]?.length ?? 0;
    expect(rows.every((row) => row.length === width)).toBe(true);
    expect(rows.length - width).toBeLessThanOrEqual(1);
    for (const edge of [rows[0], rows[1], rows.at(-1)]) expect(edge?.every(Boolean)).toBe(true);
    // Seven dark cells, a white ring inside, and a dark heart of three.
    const corner = (row: number, column: number) =>
      rows
        .slice(row, row + 7)
        .map((line) => line.slice(column, column + 7).map((white) => (white ? '·' : '#')))
        .map((line) => line.join(''));
    const expected = ['#######', '#·····#', '#·###·#', '#·###·#', '#·###·#', '#·····#', '#######'];
    expect(corner(2, 2)).toEqual(expected);
    expect(corner(2, width - 9)).toEqual(expected);
    expect(corner(width - 9, 2)).toEqual(expected);
  });

  it('is white on black in a window with other colours', () => {
    const [plain, coloured] = [false, true].map((colours) => qrCode('JARVIS', colours).split('\n'));
    expect(coloured).toEqual(plain?.map((line) => `\x1b[97;40m${line}\x1b[0m`));
  });
});
