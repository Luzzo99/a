import * as nodeCrypto from 'node:crypto';
import * as nodeNet from 'node:net';
import * as nodeUrl from 'node:url';
import * as nodeZlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Buffer as PageBuffer } from '../src/shims/buffer';
import * as pageCrypto from '../src/shims/crypto';
import { Counter, Histogram } from '../src/shims/metrics';
import { BlockList, isIP } from '../src/shims/net';
import { PassThrough, Readable } from '../src/shims/stream';
import { domainToUnicode, fileURLToPath } from '../src/shims/url';
import { inflateRawSync } from '../src/shims/zlib';

/** What takes the place of Node in the page must give the same results as Node. */

const TEXTS = ['', 'ciao', 'però — così è più bello 🚀', 'a'.repeat(1_000)];
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');

describe('crypto', () => {
  it('digests and signs like Node', () => {
    for (const text of TEXTS) {
      for (const encoding of ['hex', 'base64', 'base64url'] as const) {
        expect(pageCrypto.createHash('sha256').update(text).digest(encoding)).toBe(
          nodeCrypto.createHash('sha256').update(text).digest(encoding),
        );
        expect(pageCrypto.createHmac('sha256', 'chiave').update(text).digest(encoding)).toBe(
          nodeCrypto.createHmac('sha256', 'chiave').update(text).digest(encoding),
        );
      }
    }
    expect(() => pageCrypto.createHash('md5')).toThrow(/md5/);
  });

  it('derives the same key from a password', async () => {
    const options = { N: 1_024, r: 8, p: 1, maxmem: 64_000_000 };
    const key = await new Promise<Uint8Array>((resolve, reject) =>
      pageCrypto.scrypt('pàssword', 'sale', 32, options, (error, result) =>
        error ? reject(error) : resolve(result),
      ),
    );
    expect(hex(key)).toBe(hex(nodeCrypto.scryptSync('pàssword', 'sale', 32, options)));
  });

  it('encrypts what Node can read, and the other way round', () => {
    const key = nodeCrypto.randomBytes(32);
    const iv = nodeCrypto.randomBytes(12);
    const context = Buffer.from('utente');
    for (const text of TEXTS) {
      const [ours, theirs] = [pageCrypto, nodeCrypto].map((library) => {
        const cipher = (library as typeof nodeCrypto)
          .createCipheriv('aes-256-gcm', key, iv)
          .setAAD(context);
        const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
        return { data: hex(data), tag: hex(cipher.getAuthTag()) };
      });
      expect(ours).toEqual(theirs);
      const read = (tag: string) => {
        const decipher = pageCrypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(context).setAuthTag(Buffer.from(tag, 'hex'));
        return Buffer.concat([
          decipher.update(Buffer.from(theirs?.data ?? '', 'hex')),
          decipher.final(),
        ]).toString('utf8');
      };
      expect(read(theirs?.tag ?? '')).toBe(text);
      expect(() => read('00'.repeat(16))).toThrow();
    }
  });

  it('compares without saying where two texts differ', () => {
    const { timingSafeEqual } = pageCrypto;
    expect(timingSafeEqual(Buffer.from('uguale'), Buffer.from('uguale'))).toBe(true);
    expect(timingSafeEqual(Buffer.from('uguale'), Buffer.from('ugualo'))).toBe(false);
    expect(() => timingSafeEqual(Buffer.from('uno'), Buffer.from('quattro'))).toThrow(RangeError);
    expect(new Set([1, 2, 3].map(() => hex(pageCrypto.randomBytes(16)))).size).toBe(3);
  });

  it('draws numbers from zero up to a limit', () => {
    const drawn = Array.from({ length: 2_000 }, () => pageCrypto.randomInt(32));
    expect(new Set(drawn).size).toBe(32);
    expect(Math.min(...drawn)).toBe(0);
    expect(Math.max(...drawn)).toBe(31);
    expect(pageCrypto.randomInt(1)).toBe(0);
    expect(() => pageCrypto.randomInt(0)).toThrow(RangeError);
  });
});

describe('the other modules', () => {
  it('write bytes as text in every form', () => {
    const bytes = nodeCrypto.randomBytes(50);
    for (const encoding of ['hex', 'base64', 'base64url', 'latin1'] as const) {
      const text = bytes.toString(encoding);
      expect(PageBuffer.from(bytes).toString(encoding)).toBe(text);
      expect(hex(PageBuffer.from(text, encoding))).toBe(hex(bytes));
    }
  });

  it('recognise addresses', () => {
    const texts = ['127.0.0.1', '256.1.1.1', '1.2.3', '::1', '::ffff:10.0.0.1', 'fe80::1%eth0'];
    for (const text of [...texts, 'jarvis.it', '01.2.3.4', '1::2::3', '']) {
      if (text.includes('%')) continue;
      expect([text, isIP(text)]).toEqual([text, nodeNet.isIP(text)]);
    }
    // From the page no address can be opened.
    expect(new BlockList().check()).toBe(true);
  });

  it('read the names of sites', () => {
    for (const name of ['xn--citt-3na.it', 'XN--CITT-3NA.IT', 'jarvis.it']) {
      expect(domainToUnicode(name)).toBe(nodeUrl.domainToUnicode(name));
    }
    expect(fileURLToPath('file:///un%20nome.sql')).toBe('/un nome.sql');
  });

  it('open what is compressed, but not without a limit', () => {
    const data = Buffer.from('JARVIS '.repeat(50_000));
    const compressed = nodeZlib.deflateRawSync(data);
    expect(hex(inflateRawSync(compressed))).toBe(hex(data));
    expect(() => inflateRawSync(compressed, { maxOutputLength: 1_000 })).toThrow(RangeError);
  });

  it('pass on what is written, and say when nobody listens any more', async () => {
    const stream = new PassThrough();
    stream.write('uno');
    setTimeout(() => {
      stream.write('due');
      stream.end();
    }, 5);
    const read: string[] = [];
    for await (const chunk of stream) read.push(Buffer.from(chunk).toString());
    expect(read).toEqual(['uno', 'due']);
    expect(stream.write('tre')).toBe(false);

    let closed = 0;
    async function* endless() {
      for (;;) yield await Promise.resolve('ancora');
    }
    const source = Readable.from(endless()).on('close', () => (closed += 1));
    for await (const chunk of source) if (chunk) break;
    expect(closed).toBe(1);
  });

  it('accept every measure without keeping it', () => {
    const [counter, histogram] = [new Counter(), new Histogram()];
    expect(() => {
      (counter as unknown as { inc(labels: object): void }).inc({ kind: 'x' });
      (histogram as unknown as { startTimer(): (labels: object) => void }).startTimer()({});
    }).not.toThrow();
  });
});
