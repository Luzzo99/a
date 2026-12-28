import { toQR } from 'toqr';

/** White around the code: without it a camera does not find where it begins. */
const MARGIN = 2;
/** Two rows of the code in each line of text, since a letter is twice as tall as it is wide. */
const HALVES = { '00': ' ', '01': '▄', '10': '▀', '11': '█' } as const;
/** White on black, whatever the colours of the window are. */
const COLOURS = { on: '\x1b[97;40m', off: '\x1b[0m' };

/** A code to frame with the phone, for who draws it: a row for each text, 1 where it is dark. */
export function qrRows(text: string): string[] {
  const cells = toQR(text);
  const side = Math.sqrt(cells.length);
  return Array.from({ length: side }, (_, row) =>
    Array.from(cells.slice(row * side, (row + 1) * side)).join(''),
  );
}

/** The same, written with letters: it can be read on a dark background. */
export function qrCode(text: string, coloured = false): string {
  const rows = qrRows(text);
  const side = rows.length;
  /** What is printed is the white part, which goes on outside. */
  const isWhite = (row: number, column: number) => rows[row]?.[column] !== '1';
  const lines: string[] = [];
  for (let row = -MARGIN; row < side + MARGIN; row += 2) {
    let line = '';
    for (let column = -MARGIN; column < side + MARGIN; column += 1) {
      const above = isWhite(row, column) ? '1' : '0';
      const below = isWhite(row + 1, column) ? '1' : '0';
      line += HALVES[`${above}${below}`];
    }
    lines.push(coloured ? `${COLOURS.on}${line}${COLOURS.off}` : line);
  }
  return lines.join('\n');
}
