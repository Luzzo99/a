import { redactCredentials } from '@jarvis/shared';

export type Encoding = 'utf8' | 'utf16le' | 'latin1';

export interface TextFile {
  text: string;
  encoding: Encoding;
  /** The mark that some Windows programs put at the beginning. */
  mark: boolean;
}

/** Null for what is not text. */
export function decodeText(data: Buffer): TextFile | null {
  if (data[0] === 0xff && data[1] === 0xfe) {
    return { text: data.subarray(2).toString('utf16le'), encoding: 'utf16le', mark: true };
  }
  if (data.subarray(0, 8_192).includes(0)) return null;
  const mark = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const body = mark ? data.subarray(3) : data;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    return { text, encoding: 'utf8', mark };
  } catch {
    // An old Windows file. Every byte has a letter here, so nothing is lost when it is written back.
    return { text: body.toString('latin1'), encoding: 'latin1', mark: false };
  }
}

const MARKS: Record<Encoding, Buffer> = {
  utf8: Buffer.from([0xef, 0xbb, 0xbf]),
  utf16le: Buffer.from([0xff, 0xfe]),
  latin1: Buffer.alloc(0),
};

export function encodeText({ text, encoding, mark }: TextFile): Buffer {
  // What does not exist in the old alphabet needs the new one.
  const fits = encoding !== 'latin1' || !/[^\0-\xff]/.test(text);
  const chosen = fits ? encoding : 'utf8';
  const body = Buffer.from(text, chosen);
  return mark ? Buffer.concat([MARKS[chosen], body]) : body;
}

/** Windows ends its lines in two letters, everybody else in one. */
export const usesCrlf = (text: string) => /\r\n/.test(text) && !/[^\r]\n/.test(text);
export const toLf = (text: string) => text.replace(/\r\n/g, '\n');
export const toCrlf = (text: string) => toLf(text).replace(/\n/g, '\r\n');

/** Keys and tokens are replaced in everything that leaves the computer. */
export const outgoing = redactCredentials;
