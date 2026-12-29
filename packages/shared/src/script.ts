import { siteOf } from './sites';

/** Something to say in one breath. */
export interface Line {
  text: string;
  /** Where each of its characters is in the answer. */
  at: number[];
  /** Where in the answer the next one begins. */
  next: number;
}

/**
 * Longer than this a sentence is said in two times: some browsers stop in the middle of what takes
 * them more than a quarter of a minute.
 */
export const LONGEST_LINE = 220;

/** A full stop after these does not end a sentence. */
const SHORTENED = new Set(
  `es sig sigg sigra dott dottssa dr drssa prof profssa proff ing avv arch geom rag mons art artt nr
   num pag pagg pp fig figg tab cfr vs ca tel cell vol voll ss sta mr mrs ms jr sr approx dept`.split(
    /\s+/,
  ),
);
/** Nor after these, when a number follows. */
const NUMBERED = new Set(['cap', 'sez', 'no', 'ch', 'sect']);
/** An initial, or more of them as in "S.p.A.". */
const INITIALS = /^(?:\p{L}{1,2}\.)*\p{L}$|^(?:\p{L}{1,2}\.)+\p{L}{1,2}$/u;

const FENCE = /[ \t]*(`{3,}|~{3,})[^\n]*/y;
const RULE = /[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]/;
/** The line between the titles of a table and its rows. */
const UNDER_TITLES = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** The signs before the words of a line: a title, an item, something quoted. */
const BEGINNING = /(?:[ \t]*(?:>|(?:#{1,6}|[-*+•]|\d{1,3}[.)])[ \t]+)(?:\[[ xX]\][ \t]+)?)*[ \t]*/y;

const LINK = /!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"\n]*")?\)/y;
const ADDRESS = /<?(https?:\/\/[^\s<>]+)>?/iy;
const TAG = /<\/?[a-z][^<>\n]*>/iy;
const ENTITY = /&(amp|lt|gt|quot|#39|nbsp);/y;
/** Drawings, and the signs that change how they look. */
const PICTURE =
  /(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{E0020}-\u{E007F}]|[\u{FE00}-\u{FE0F}]|\u{200D}|\u{20E3})+/uy;
/** What stands between two things written on one line. */
const BETWEEN = /[ \t]*(?:[\u{2190}-\u{21FF}•·|]|[-=]>)[ \t]*/uy;
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  nbsp: ' ',
};

/** Words before which who speaks can take breath. */
const JOINING =
  /\s(?=(?:e|ed|o|oppure|ma|però|perché|quindi|mentre|quando|se|che|come|dove|con|per|dopo|prima|and|or|but|because|so|while|when|if|that|as|where|with|for|after|before)\s)/gi;

const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);
const isLetter = (character: string | undefined) =>
  character !== undefined && /[\p{L}\p{N}]/u.test(character);
const isSmall = (character: string) => character !== character.toUpperCase();

function matchAt(pattern: RegExp, text: string, position: number): RegExpExecArray | null {
  pattern.lastIndex = position;
  return pattern.exec(text);
}

/** The words between two points of a line, without the signs that give them their look. */
class Words {
  text = '';
  readonly at: number[] = [];

  add(words: string, position: number, step: 0 | 1 = 1): void {
    for (let index = 0; index < words.length; index += 1) {
      const character = words.charAt(index);
      const space = /\s/.test(character);
      if (space && (!this.text || this.text.endsWith(' '))) continue;
      this.text += space ? ' ' : character;
      this.at.push(position + index * step);
    }
  }

  /** Stops before what has begun and is not there in full yet, unless the line is `complete`. */
  read(source: string, from: number, to: number, complete: boolean): void {
    let position = from;
    while (position < to) {
      const character = source.charAt(position);
      const after = source.charAt(position + 1);
      if (character === '\\' && /[!-/:-@[-`{-~]/.test(after)) {
        this.add(after, position + 1);
        position += 2;
        continue;
      }
      const link = matchAt(LINK, source, position);
      if (link) {
        const start = position + link[0].indexOf('[') + 1;
        this.read(source, start, start + (link[1] as string).length, true);
        position += link[0].length;
        continue;
      }
      if (character === '[' && !complete) {
        const end = source.indexOf(']', position);
        if (end < 0 || end + 1 >= to || source.charAt(end + 1) === '(') return;
      }
      const address = matchAt(ADDRESS, source, position);
      if (address) {
        // The signs that end a sentence are not a part of the address.
        const url = (address[1] as string).replace(/[.,;:!?)\]*_]+$/, '');
        const end = address[0].startsWith('<')
          ? address[0].length
          : url.length + address[0].indexOf(url);
        if (!complete && position + address[0].length >= to) return;
        this.add(siteOf(url), position, 0);
        position += end;
        continue;
      }
      const tag = matchAt(TAG, source, position);
      if (tag) {
        this.add(' ', position);
        position += tag[0].length;
        continue;
      }
      if (character === '<' && !complete && /[a-z/]/i.test(after || 'a')) return;
      const skipped =
        matchAt(PICTURE, source, position)?.[0] ??
        (/[`[\]]/.test(character) ? character : null) ??
        (/[*~]/.test(character) && !(after === ' ' && this.text.endsWith(' '))
          ? character
          : null) ??
        // In the middle of a name it is a part of it.
        (character === '_' && !(isLetter(source[position - 1]) && isLetter(after))
          ? character
          : null);
      if (skipped) {
        position += skipped.length;
        continue;
      }
      const between = matchAt(BETWEEN, source, position);
      if (between) {
        if (this.text) this.add(', ', position, 0);
        position += between[0].length;
        continue;
      }
      const entity = matchAt(ENTITY, source, position);
      if (entity) {
        this.add(ENTITIES[entity[1] as string] as string, position);
        position += entity[0].length;
        continue;
      }
      this.add(character, position);
      position += 1;
    }
  }
}

/** Whether a sentence ends with the full stop at `position`. */
function endsWithStop(text: string, position: number, next: string): boolean {
  const word = /[^\s([{«“"'’]*$/.exec(text.slice(0, position))?.[0] ?? '';
  const plain = word.replace(/\./g, '').toLowerCase();
  if (INITIALS.test(word) || SHORTENED.has(plain)) return false;
  return !(NUMBERED.has(plain) && /\d/.test(next));
}

/** Where the first sentences of a text end, all those that can be said together. */
function endOfSentences(text: string, complete: boolean, longest: number): number | null {
  let found: number | null = null;
  for (const match of text.matchAll(/[.!?…]+["'”’»)]*(?=\s)/g)) {
    const end = match.index + match[0].length;
    const next = text.slice(end).trimStart().charAt(0);
    if (!next || isSmall(next)) continue;
    if (match[0].startsWith('.') && !match[0].startsWith('..')) {
      if (!endsWithStop(text, match.index, next)) continue;
    }
    if (found !== null && end > longest) break;
    found = end;
  }
  const whole = text.trimEnd().length;
  if (complete && (found === null || whole <= longest)) found = whole;
  if (found !== null && found <= longest) return found;
  if (text.length <= longest) return null;
  // Too long: it stops where who reads would take breath.
  const part = text.slice(0, longest);
  const breath = Math.max(
    ...[', ', '; ', ': ', ' – ', ' — ', ') '].map((s) => part.lastIndexOf(s)),
  );
  if (breath > longest / 3) return breath + 1;
  const joining = [...part.matchAll(JOINING)].at(-1)?.index ?? 0;
  return joining > longest / 3 ? joining : Math.max(part.lastIndexOf(' '), 1);
}

/**
 * Jumps over what is for the eyes, from the beginning of a line. Null when it cannot be told yet:
 * the answer is still being written.
 */
function skipDrawn(answer: string, from: number, whole: boolean): number | null {
  const lineAt = (start: number) => {
    const end = answer.indexOf('\n', start);
    return end < 0
      ? { text: answer.slice(start), next: answer.length, ended: whole }
      : { text: answer.slice(start, end), next: end + 1, ended: true };
  };
  const line = lineAt(from);
  if (!line.text.trim()) return line.ended ? line.next : null;
  const fence = matchAt(FENCE, answer, from);
  if (fence) {
    const sign = fence[1] as string;
    for (let start = line.next; start < answer.length;) {
      const other = lineAt(start);
      const text = other.text.trim();
      if (text.startsWith(sign) && !text.replaceAll(sign.charAt(0), '')) return other.next;
      start = other.next;
    }
    return whole ? answer.length : null;
  }
  // The beginning of a rule, of an item, of a word in bold or of some code.
  if (!line.ended && /^[ \t]*[-*_`~=|#>+\d.)[\]: \t]*$/.test(line.text)) return null;
  if (RULE.test(line.text) || DEFINITION.test(line.text)) return line.ended ? line.next : null;
  if (!line.text.includes('|')) return from;

  // The titles of a table look like any other line until the one that follows.
  if (!line.ended) return null;
  if (line.next >= answer.length) return whole ? from : null;
  const second = lineAt(line.next);
  if (!second.ended && /^[ \t|:-]*$/.test(second.text)) return null;
  if (!second.text.includes('-') || !UNDER_TITLES.test(second.text)) return from;
  let start = second.next;
  while (start < answer.length) {
    const row = lineAt(start);
    if (!row.text.includes('|')) {
      // Without its first sign a row can still turn out to be one.
      if (row.ended || /^[ \t]*[^|\s]/.test(row.text)) return start;
      return null;
    }
    start = row.next;
  }
  return whole ? answer.length : null;
}

/**
 * The next words of an answer to say aloud. Null when there is nothing to say yet: `whole` tells
 * that the answer is finished, and nothing else will follow.
 */
export function nextLine(
  answer: string,
  from: number,
  whole: boolean,
  longest = LONGEST_LINE,
): Line | null {
  let position = from;
  while (position < answer.length) {
    if (position === 0 || answer.charAt(position - 1) === '\n') {
      const after = skipDrawn(answer, position, whole);
      if (after === null) return null;
      if (after > position) {
        position = after;
        continue;
      }
      position += matchAt(BEGINNING, answer, position)?.[0].length ?? 0;
    }
    const newline = answer.indexOf('\n', position);
    const to = newline < 0 ? answer.length : newline;
    const ended = whole || newline >= 0;
    const words = new Words();
    words.read(answer, position, to, ended);
    const end = endOfSentences(words.text, ended, longest);
    if (end === null) return null;
    const text = words.text.slice(0, end).trimEnd();
    const rest = end + words.text.slice(end).search(/\S/);
    position = rest >= end ? (words.at[rest] as number) : Math.min(to + 1, answer.length);
    if (hasWords(text)) return { text, at: words.at.slice(0, text.length), next: position };
  }
  return null;
}

/** Everything in an answer that can be said, for who does not have to begin before its end. */
export function spokenText(answer: string): string {
  const lines: string[] = [];
  let from = 0;
  for (;;) {
    const line = nextLine(answer, from, true);
    if (!line) return lines.join('\n');
    lines.push(line.text);
    from = line.next;
  }
}
