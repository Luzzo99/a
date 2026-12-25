import { Inflate } from 'fflate';
import { Buffer } from './buffer';

/** Compressed bytes given at a time: 16 KB become at most 16 MB. */
const SLICE = 16_384;

/** Stops as soon as the result is longer than allowed, without waiting for the end. */
export function inflateRawSync(
  data: Uint8Array,
  { maxOutputLength = Infinity }: { maxOutputLength?: number } = {},
): Buffer {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const inflate = new Inflate((chunk) => {
    length += chunk.length;
    if (length > maxOutputLength) throw new RangeError('Cannot create a Buffer that large');
    chunks.push(chunk);
  });
  for (let start = 0; start < data.length; start += SLICE) {
    inflate.push(data.subarray(start, start + SLICE), start + SLICE >= data.length);
  }
  return Buffer.concat(chunks);
}
