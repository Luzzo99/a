const HEADER = 44;
const BYTES = 2;

/** A file that every phone and every browser can play. */
export function wav(sounds: readonly Float32Array[], rate: number): Uint8Array {
  const samples = sounds.reduce((sum, sound) => sum + sound.length, 0);
  const file = new DataView(new ArrayBuffer(HEADER + samples * BYTES));
  const text = (at: number, word: string) => {
    for (let index = 0; index < word.length; index += 1) {
      file.setUint8(at + index, word.charCodeAt(index));
    }
  };
  text(0, 'RIFF');
  file.setUint32(4, HEADER - 8 + samples * BYTES, true);
  text(8, 'WAVEfmt ');
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true);
  file.setUint16(22, 1, true);
  file.setUint32(24, rate, true);
  file.setUint32(28, rate * BYTES, true);
  file.setUint16(32, BYTES, true);
  file.setUint16(34, 8 * BYTES, true);
  text(36, 'data');
  file.setUint32(40, samples * BYTES, true);
  let at = HEADER;
  for (const sound of sounds) {
    for (const value of sound) {
      file.setInt16(at, Math.round(Math.max(-1, Math.min(1, value)) * 0x7fff), true);
      at += BYTES;
    }
  }
  return new Uint8Array(file.buffer);
}
