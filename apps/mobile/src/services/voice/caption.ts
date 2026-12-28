/** As many characters as the eye takes in at once, as under a film. */
const LONGEST = 84;
/** So that the last part is not a single word. */
const SPARE = 12;

function endOfPart(words: string, start: number): number {
  const newline = words.indexOf('\n', start);
  const end = newline < 0 ? words.length : newline + 1;
  const length = end - start;
  if (length <= LONGEST) return end;
  const room = Math.min(LONGEST, Math.ceil(length / Math.ceil(length / LONGEST)) + SPARE);
  const part = words.slice(start, start + room);
  // Better where who speaks takes breath.
  const breath = /^.*[,;:.!?…)] /s.exec(part)?.[0].length ?? 0;
  const space = part.lastIndexOf(' ') + 1;
  return start + (breath > room / 2 ? breath : space || room);
}

/** The part to show of what a voice is saying: up to the word it has reached, and what follows. */
export function captionAt(words: string, said: number): { said: string; next: string } {
  let start = 0;
  let end = endOfPart(words, 0);
  while (end <= said && end < words.length) {
    start = end;
    end = endOfPart(words, start);
  }
  const word = /^\s*\S*/.exec(words.slice(said, end))?.[0].length ?? 0;
  return {
    said: words.slice(start, said + word),
    next: words.slice(said + word, end).trimEnd(),
  };
}
