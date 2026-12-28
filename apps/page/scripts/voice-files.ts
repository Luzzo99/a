/**
 * The natural voice as a page gives it to who asks for it: in many small files, so that a connection
 * that falls loses little.
 *
 * Node loads this file directly: no import without its extension, and only types to take away.
 */
import type { VoiceFiles } from '../src/server/voice-list.ts';

const PART = 8_000_000;

export function voiceFiles(
  id: string,
  files: Iterable<[name: string, data: Uint8Array]>,
): Map<string, Uint8Array> {
  const list: VoiceFiles = { id, files: [] };
  const made = new Map<string, Uint8Array>();
  for (const [name, data] of files) {
    const parts: { name: string; size: number }[] = [];
    for (let from = 0; from < data.length; from += PART) {
      const part = data.subarray(from, from + PART);
      const partName = `${name.replace(/\W+/g, '-')}-${parts.length}.bin`;
      parts.push({ name: partName, size: part.length });
      made.set(partName, part);
    }
    list.files.push({ name, parts });
  }
  made.set('voice.json', new TextEncoder().encode(JSON.stringify(list)));
  return made;
}
