/** A word of a text, as it sounds, with where it is. */
interface Word {
  sound: string;
  start: number;
  end: number;
}

function wordsIn(text: string): Word[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({
    // Who writes down a voice is not always right about the accents.
    sound: match[0]
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, ''),
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** How many letters to change, at most, to make one word out of the other. */
function distance(a: string, b: string): number {
  let above = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const line = [row];
    for (let column = 1; column <= b.length; column += 1) {
      const changed = (above[column - 1] ?? 0) + (a[row - 1] === b[column - 1] ? 0 : 1);
      line.push(Math.min(changed, (above[column] ?? 0) + 1, (line[column - 1] ?? 0) + 1));
    }
    above = line;
  }
  return above[b.length] ?? 0;
}

function soundsLike(a: string, b: string): boolean {
  if (a === b) return true;
  const longest = Math.max(a.length, b.length);
  // The longer the word, the more of it can be misheard.
  const wrong = longest < 4 ? 0 : Math.ceil(longest / 4);
  return Math.abs(a.length - b.length) <= wrong && distance(a, b) <= wrong;
}

/** How many words from `from` on are the same as those said from `at` on, forgiving one now and then. */
function sameWords(heard: Word[], from: number, said: Word[], at: number): number {
  let length = 0;
  let i = from;
  let j = at;
  const same = (a: number, b: number) =>
    !!heard[a] && !!said[b] && soundsLike(heard[a].sound, said[b].sound);
  while (same(i, j) || length > 0) {
    if (same(i, j)) {
      i += 1;
      j += 1;
      length = i - from;
      continue;
    }
    // One word wrong, one more or one less, among others that are right.
    const [di, dj] =
      [
        [1, 1],
        [1, 0],
        [0, 1],
      ].find(([a = 0, b = 0]) => same(i + a, j + b) && same(i + a + 1, j + b + 1)) ?? [];
    if (di === undefined || dj === undefined) break;
    i += di;
    j += dj;
  }
  return length;
}

/** Fewer words than these can be the same by chance. */
const ENOUGH_WORDS = 3;

/**
 * What a person said, out of what a microphone heard while JARVIS was speaking too: the loudspeaker
 * is next to it.
 */
export function withoutEcho(heard: string, said: string): string {
  const mine = wordsIn(heard);
  const his = wordsIn(said);
  let kept = '';
  let from = 0;
  let index = 0;
  while (index < mine.length) {
    let echo = 0;
    for (let at = 0; at < his.length; at += 1) {
      echo = Math.max(echo, sameWords(mine, index, his, at));
    }
    const isAll = index + echo === mine.length && from === 0 && index === 0;
    if (echo >= ENOUGH_WORDS || (echo > 0 && isAll)) {
      kept += heard.slice(from, mine[index]?.start);
      index += echo;
      from = mine[index - 1]?.end ?? heard.length;
      // The signs after a word go with it.
      from += /^[^\p{L}\p{N}\s]*/u.exec(heard.slice(from))?.[0].length ?? 0;
    } else {
      index += 1;
    }
  }
  return (kept + heard.slice(from)).replace(/ {2,}/g, ' ').trim();
}

/** Words that alone are enough to ask for silence. */
const ENOUGH = /^(?:basta|stop|ferma|fermati|aspetta|zitto|silenzio|jarvis|wait|enough|quiet)$/;

/** Whether what was heard while JARVIS speaks is somebody who wants to say something. */
export function interrupts(heard: string, said: string): boolean {
  const words = wordsIn(withoutEcho(heard, said));
  return words.length > 1 || words.some(({ sound }) => ENOUGH.test(sound));
}

/** The name, also as it is written by who does not know it. */
const NAME = /^(?:[jg]i?[ae]r[vw][iey]s?|charvis)$/;
/** Before the name these call JARVIS, and what one wants from it comes after. */
const GREETINGS = /^(?:ehi|hey|ehy|ei|ok|okay|okei|senti|ascolta|allora|scusa|oh?|listen|so)$/;
/** After these the name is part of the sentence, which is about JARVIS: "parlami di Jarvis". */
const ABOUT =
  /^(?:di|a|ad|da|in|con|su|per|tra|fra|il|lo|la|un|una|del|dal|al|sul|nel|e|ed|o|che|come|se|about|of|the|an|to|with|for|and|or|like|than|is)$/;

/**
 * What to send when the last word is the name of JARVIS, as one does at the end of a sentence to be
 * answered. Null when it is not, or when it is only being called or talked about.
 */
export function endingWithName(heard: string): string | null {
  const words = wordsIn(heard);
  const last = words.at(-1);
  const before = words.slice(0, -1);
  if (!last || !NAME.test(last.sound) || before.every(({ sound }) => GREETINGS.test(sound))) {
    return null;
  }
  // With a sign between the two he is being called all the same.
  const isAbout = /^\s*$/.test(heard.slice(before.at(-1)?.end, last.start));
  if (isAbout && ABOUT.test(before.at(-1)?.sound ?? '')) return null;
  return heard
    .slice(0, last.start)
    .replace(/[\s,;:–—-]+$/, '')
    .trim();
}
