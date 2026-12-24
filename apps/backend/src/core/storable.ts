/**
 * PostgreSQL refuses the character zero and the lone halves of the characters that take two places.
 * Both can arrive from anywhere: a document, a web page, a model, a client that sends them on
 * purpose.
 */
export function storableText(text: string): string {
  return (text.includes('\0') ? text.replaceAll('\0', '') : text).toWellFormed();
}

/** Whole pairs come first, so that they are not taken for two lone halves. */
const ESCAPES =
  /\\(?:ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}|(u0000)|(ud[89a-f][0-9a-f]{2})|[^])/gi;

/** The same for a text in JSON, where they are written with an escape. */
export function storableJson(json: string): string {
  if (!json.includes('\\u')) return json;
  return json.replace(ESCAPES, (escape, zero?: string, half?: string) =>
    zero ? '' : half ? '\ufffd' : escape,
  );
}
