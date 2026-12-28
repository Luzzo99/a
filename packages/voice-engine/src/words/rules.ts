/** What to look for in a text, and how to say it. */
export type Rule = readonly [
  pattern: RegExp,
  words: string | ((found: string, ...parts: (string | undefined)[]) => string),
];

export const apply = (text: string, rules: readonly Rule[]): string =>
  rules.reduce(
    (result, [pattern, words]) =>
      typeof words === 'string' ? result.replace(pattern, words) : result.replace(pattern, words),
    text,
  );

/** One of these words, the longest first: "km/h" is not "km". */
export const anyOf = (words: Iterable<string>): string =>
  [...words]
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'))
    .join('|');

/** Nothing of a word or of a number follows. */
export const END = String.raw`(?![\p{L}\p{N}])`;

/** "007" and the numbers nobody could say in one breath are read one figure at a time. */
export const isSpelled = (digits: string): boolean => /^0\d/.test(digits) || digits.length > 12;

/** The figures of a phone number, three by three: who listens has to write them down. */
export function inGroups(digits: string, name: (digit: string) => string): string {
  const groups: string[] = [];
  let rest = digits;
  while (rest.length > 4) {
    groups.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  groups.push(rest);
  return groups.map((group) => [...group].map(name).join(' ')).join(', ');
}

/** Addresses of a person, of a site or of a file, and the numbers of a phone. */
export const EMAIL = /\b([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)/g;
export const SITE =
  /\b(?:https?:\/\/)?(?:www\.)?((?:[\w-]+\.)+(?:it|com|org|net|eu|gov|edu|io|ai|app|dev|info|tv|uk|de|fr|es|ch))\b(?!\.\w)(?:\/(?:[^\s,;)]*[^\s,;).!?])?)?/g;
export const FILE =
  /\b([\w-]+)\.(pdf|docx?|xlsx?|pptx?|txt|csv|jpe?g|png|gif|mp3|mp4|zip|md|tsx?|jsx?|py|json|html?|css|sql|exe|log)\b/gi;
export const PHONE =
  /(?:(\+|\b00)(\d{1,3})[ .-]?)?\b((?:0|3|800)\d{1,3}(?:[ .-]?\d{2,8}){1,4})\b(?![,.]\d|\s?[€%])/g;
