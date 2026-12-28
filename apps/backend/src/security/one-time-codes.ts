import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * The codes that change every half minute, as RFC 6238 describes them. The numbers are the ones that
 * every app takes for granted: some ignore the others even when the link asks for them.
 */
const STEP_MS = 30_000;
const DIGITS = 6;
const SECRET_BYTES = 20;
/** For who types slowly, and for a phone whose clock is a little off. */
const STEPS_AROUND = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Without what is easy to take for something else: O and 0, I, L and 1. */
const EASY = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECOVERY_CODES = 10;
const RECOVERY_GROUPS = 3;
const GROUP = 4;

export function newSecret(): string {
  let bits = '';
  for (const byte of randomBytes(SECRET_BYTES)) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{5}/g) ?? []).map((five) => BASE32[parseInt(five, 2)]).join('');
}

function bytesOf(secret: string): Buffer {
  const bits = [...secret].map((letter) => BASE32.indexOf(letter).toString(2).padStart(5, '0'));
  return Buffer.from((bits.join('').match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export const stepAt = (now: Date) => Math.floor(now.getTime() / STEP_MS);

export function codeOf(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', bytesOf(secret)).update(counter).digest();
  const start = (digest.at(-1) as number) & 15;
  const number = digest.readUInt32BE(start) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
}

/** The half minute that a code belongs to, or null when it is not one of those of now. */
export function stepOf(secret: string, code: string, now: Date): number | null {
  if (!new RegExp(`^\\d{${DIGITS}}$`).test(code)) return null;
  const current = stepAt(now);
  let found: number | null = null;
  // Always all of them: the time it takes says nothing.
  for (let step = current - STEPS_AROUND; step <= current + STEPS_AROUND; step += 1) {
    if (timingSafeEqual(Buffer.from(codeOf(secret, step)), Buffer.from(code))) found = step;
  }
  return found;
}

/** What an app that makes the codes reads, as a link or as a picture. */
export function codesLink(secret: string, account: string, issuer: string): string {
  const label = [issuer, account].map(encodeURIComponent).join(':');
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

/** Each one lets in once who has lost the phone. */
export function newRecoveryCodes(): string[] {
  const group = () =>
    Array.from({ length: GROUP }, () => EASY[randomInt(EASY.length)] as string).join('');
  return Array.from({ length: RECOVERY_CODES }, () =>
    Array.from({ length: RECOVERY_GROUPS }, group).join('-'),
  );
}

/** As it was given, whichever way it has been typed. Null when it cannot be one. */
export function asRecoveryCode(typed: string): string | null {
  const letters = typed.toUpperCase().replace(/[\s-]/g, '');
  if (letters.length !== RECOVERY_GROUPS * GROUP) return null;
  return (letters.match(new RegExp(`.{${GROUP}}`, 'g')) as string[]).join('-');
}
