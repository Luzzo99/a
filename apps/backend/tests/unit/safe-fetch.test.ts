import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress, SafeFetcher } from '../../src/security/safe-fetch';
import { localFetcher, MockServer } from '../support/http';

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'localhost',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '151.101.1.69', '2606:4700::1111'])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('SafeFetcher', () => {
  const target = new MockServer(() => ({ body: 'interno' }));
  const other = new MockServer(({ headers }) => ({ body: { headers } }));
  beforeAll(async () => {
    await target.start();
    await other.start();
  });
  afterAll(async () => {
    await target.stop();
    await other.stop();
  });

  it.each([
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://8.8.8.8:22/',
    'http://utente:password@example.com/', // secret-scan: allow
    'file:///etc/passwd',
    'gopher://example.com/',
    'non un indirizzo',
  ])('refuses %s before connecting', async (url) => {
    await expect(new SafeFetcher().fetch(url)).rejects.toMatchObject({ code: 'blocked_url' });
  });

  it('refuses a public name that resolves to a private address', async () => {
    const fetcher = new SafeFetcher({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    await expect(fetcher.fetch('http://innocuo.example/')).rejects.toMatchObject({
      code: 'blocked_url',
    });
    expect(target.take()).toHaveLength(0);
  });

  it('checks every redirect as if it were the first address', async () => {
    const fetcher = localFetcher();
    const { port } = new URL(target.url);
    for (const location of [
      'http://169.254.169.254/latest/meta-data',
      `http://interno.example:${port}/`,
      'file:///etc/passwd',
    ]) {
      target.handler = ({ url }) =>
        url.pathname === '/' ? { status: 302, headers: { location } } : { body: 'segreto' };
      target.take();
      await expect(fetcher.fetch(`http://sito.example:${port}/`)).rejects.toMatchObject({
        code: 'blocked_url',
      });
      expect(target.take()).toHaveLength(1);
    }
  });

  it('follows redirects without giving credentials to another host', async () => {
    target.handler = () => ({ status: 307, headers: { location: `${other.url}/arrivo` } });
    const response = await new SafeFetcher().fetch(target.url, {
      allowPrivate: true,
      headers: { authorization: 'Bearer segreto', 'x-api-key': 'segreto', accept: 'text/plain' },
    });
    const { headers } = JSON.parse(response.text()) as { headers: Record<string, string> };
    expect(headers.accept).toBe('text/plain');
    expect(JSON.stringify(headers)).not.toContain('segreto');
    await expect(
      new SafeFetcher().fetch(target.url, { allowPrivate: true, sameOrigin: true }),
    ).rejects.toMatchObject({ code: 'blocked_url' });
  });

  it('stops after too many redirects', async () => {
    target.handler = () => ({ status: 302, headers: { location: '/ancora' } });
    await expect(new SafeFetcher().fetch(target.url, { allowPrivate: true })).rejects.toThrow(
      /reindirizzamenti/,
    );
  });

  it('limits size and time', async () => {
    target.handler = () => ({ body: 'x'.repeat(10_000) });
    const cut = await new SafeFetcher().fetch(target.url, { allowPrivate: true, maxBytes: 100 });
    expect(cut.truncated).toBe(true);
    expect(cut.body).toHaveLength(100);

    target.handler = () => new Promise(() => undefined);
    await expect(
      new SafeFetcher().fetch(target.url, { allowPrivate: true, timeoutMs: 100 }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('decodes the declared character set', async () => {
    target.handler = () => ({
      headers: { 'content-type': 'text/html; charset=iso-8859-1' },
      body: Buffer.from('perch\xe9', 'latin1') as unknown as string,
    });
    const response = await new SafeFetcher().fetch(target.url, { allowPrivate: true });
    expect(response.text()).toBe('perché');
  });
});
