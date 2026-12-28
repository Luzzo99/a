export interface ImageInfo {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  width: number;
  height: number;
}

const ascii = (data: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...data.subarray(start, end));

/** Frame headers of a JPEG, which hold its size. The other codes in their range mean other things. */
const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function jpegSize(view: DataView): [number, number] | null {
  let position = 2;
  while (position + 9 < view.byteLength) {
    if (view.getUint8(position) !== 0xff) return null;
    const marker = view.getUint8(position + 1);
    // A filler, or a marker with nothing after it.
    if (marker === 0xff) position += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) position += 2;
    else if (isFrame(marker)) return [view.getUint16(position + 7), view.getUint16(position + 5)];
    else position += 2 + view.getUint16(position + 2);
  }
  return null;
}

const uint24 = (view: DataView, position: number) =>
  view.getUint16(position, true) | (view.getUint8(position + 2) << 16);

function webpSize(view: DataView, kind: string): [number, number] | null {
  switch (kind) {
    case 'VP8X':
      return [uint24(view, 24) + 1, uint24(view, 27) + 1];
    case 'VP8 ':
      return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    case 'VP8L': {
      const bits = view.getUint32(21, true);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    default:
      return null;
  }
}

/** Shorter than this it is not an image, whatever its first bytes say. */
const MIN_BYTES = 32;

/**
 * What an image is, judged on its bytes: names and types declared by whoever sends it prove nothing.
 * Null for everything else.
 */
export function imageInfo(data: Uint8Array): ImageInfo | null {
  if (data.length < MIN_BYTES) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const found = ((): [ImageInfo['mimeType'], [number, number] | null] | null => {
    if (view.getUint16(0) === 0xffd8) return ['image/jpeg', jpegSize(view)];
    if (ascii(data, 0, 8) === '\x89PNG\r\n\x1a\n' && ascii(data, 12, 16) === 'IHDR') {
      return ['image/png', [view.getUint32(16), view.getUint32(20)]];
    }
    if (/^GIF8[79]a$/.test(ascii(data, 0, 6))) {
      return ['image/gif', [view.getUint16(6, true), view.getUint16(8, true)]];
    }
    if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP') {
      return ['image/webp', webpSize(view, ascii(data, 12, 16))];
    }
    return null;
  })();
  const [mimeType, size] = found ?? [];
  if (!mimeType || !size || size[0] < 1 || size[1] < 1) return null;
  return { mimeType, width: size[0], height: size[1] };
}
