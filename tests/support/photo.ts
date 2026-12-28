import type { Page } from 'playwright';

/** What a phone writes in its photos, and is nobody else's business. */
const PLACE = '45.4642 N, 9.1900 E\0';

/** Turned by a quarter: phones keep a photo the way their sensor lies. */
const TURNED = 6;

/** The part of a JPEG where phones write how, and where, it was taken. */
function exif(): Buffer {
  const entries = 2;
  const table = Buffer.alloc(8 + 2 + entries * 12 + 4);
  table.write('II*\0', 'latin1');
  table.writeUInt32LE(8, 4);
  table.writeUInt16LE(entries, 8);
  const entry = (index: number, tag: number, type: number, count: number, value: number) => {
    const start = 10 + index * 12;
    table.writeUInt16LE(tag, start);
    table.writeUInt16LE(type, start + 2);
    table.writeUInt32LE(count, start + 4);
    table.writeUInt32LE(value, start + 8);
  };
  entry(0, 0x010e, 2, PLACE.length, table.length);
  entry(1, 0x0112, 3, 1, TURNED);
  const data = Buffer.concat([Buffer.from('Exif\0\0'), table, Buffer.from(PLACE)]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

/** A photo as large as those of a phone: once straight, blue above and yellow below. */
export async function photoOfPhone(page: Page): Promise<Buffer> {
  const address = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4032;
    canvas.height = 3024;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#0057b7';
    context.fillRect(0, 0, 2016, 3024);
    context.fillStyle = '#ffd700';
    context.fillRect(2016, 0, 2016, 3024);
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  const jpeg = Buffer.from(address.slice(address.indexOf(',') + 1), 'base64');
  return Buffer.concat([jpeg.subarray(0, 2), exif(), jpeg.subarray(2)]);
}
