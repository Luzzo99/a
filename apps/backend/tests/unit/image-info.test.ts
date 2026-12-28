import { describe, expect, it } from 'vitest';
import { imageInfo } from '../../src/core/image-info';
import { gif, jpeg, png, webp } from '../support/files';

describe('the kind and the size of a picture', () => {
  it.each([
    ['a JPEG', jpeg(4032, 3024), 'image/jpeg', 4032, 3024],
    ['a PNG', png(640, 480), 'image/png', 640, 480],
    ['a GIF', gif(320, 200), 'image/gif', 320, 200],
    ['a WebP with losses', webp('VP8 ', 1200, 900), 'image/webp', 1200, 900],
    ['a WebP without losses', webp('VP8L', 16_000, 9_000), 'image/webp', 16_000, 9_000],
    ['an extended WebP', webp('VP8X', 70_000, 3), 'image/webp', 70_000, 3],
  ])('of %s are read from its bytes', (_name, data, mimeType, width, height) => {
    expect(imageInfo(data)).toEqual({ mimeType, width, height });
  });

  it.each([
    ['nothing', Buffer.alloc(0)],
    ['a text', Buffer.from('Non sono una foto, anche se lo dice il mio nome.')],
    ['a drawing made of code', Buffer.from('<svg onload="alert(1)"/>'.padEnd(80))],
    ['a JPEG without a size', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(60)])],
    ['a JPEG that ends early', jpeg(100, 100).subarray(0, 60)],
    ['a picture without pixels', png(0, 10)],
    ['a WebP of an unknown kind', Buffer.from('RIFF....WEBPVP9 '.padEnd(40))],
  ])('does not take %s for one', (_name, data) => {
    expect(imageInfo(data)).toBeNull();
  });

  it('always ends, whatever the bytes', () => {
    const start = performance.now();
    // Segments of no length would never bring the search forward.
    const stuck = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      Buffer.from('ffe00000'.repeat(500_000), 'hex'),
    ]);
    expect(imageInfo(stuck)).toBeNull();
    for (let seed = 0; seed < 2_000; seed += 1) {
      const data = Buffer.from(jpeg(100, 100));
      data[(seed * 7919) % data.length] = seed % 256;
      imageInfo(data);
    }
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
