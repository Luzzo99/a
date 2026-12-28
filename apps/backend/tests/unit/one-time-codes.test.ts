import { describe, expect, it } from 'vitest';
import {
  asRecoveryCode,
  codeOf,
  codesLink,
  newRecoveryCodes,
  newSecret,
  stepAt,
  stepOf,
} from '../../src/security/one-time-codes';

/** The key of the examples of RFC 6238: "12345678901234567890". */
const EXAMPLE = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('codes of half a minute', () => {
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130'],
  ])('are the ones of the standard at second %i', (seconds, code) => {
    expect(codeOf(EXAMPLE, stepAt(new Date(seconds * 1000)))).toBe(code);
  });

  it('are accepted a little before and a little after', () => {
    const now = new Date('2027-01-04T10:00:15Z');
    const step = stepAt(now);
    for (const around of [-1, 0, 1]) {
      expect(stepOf(EXAMPLE, codeOf(EXAMPLE, step + around), now)).toBe(step + around);
    }
    for (const far of [-2, 2]) {
      expect(stepOf(EXAMPLE, codeOf(EXAMPLE, step + far), now)).toBeNull();
    }
  });

  it('are six digits and nothing else', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '12 456', '１２３４５６']) {
      expect(stepOf(EXAMPLE, code, new Date())).toBeNull();
    }
  });

  it('come from a key that is new every time', () => {
    const keys = Array.from({ length: 50 }, newSecret);
    expect(new Set(keys).size).toBe(50);
    // 160 bits, as the standard recommends.
    for (const key of keys) expect(key).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('are explained to the app that makes them with a link', () => {
    const link = new URL(codesLink(EXAMPLE, 'anna+prova@example.com', 'JARVIS'));
    expect(link.protocol).toBe('otpauth:');
    expect(link.host).toBe('totp');
    expect(decodeURIComponent(link.pathname)).toBe('/JARVIS:anna+prova@example.com');
    expect(Object.fromEntries(link.searchParams)).toEqual({ secret: EXAMPLE, issuer: 'JARVIS' });
  });
});

describe('recovery codes', () => {
  it('are ten, different, without letters easy to mistake', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^([A-HJKMNP-Z2-9]{4}-){2}[A-HJKMNP-Z2-9]{4}$/);
  });

  it('are recognised however they are typed', () => {
    expect(asRecoveryCode(' 5s4k pr6haw2q ')).toBe('5S4K-PR6H-AW2Q');
    expect(asRecoveryCode('5S4K-PR6H-AW2Q')).toBe('5S4K-PR6H-AW2Q');
    expect(asRecoveryCode('123456')).toBeNull();
    expect(asRecoveryCode('')).toBeNull();
  });
});
