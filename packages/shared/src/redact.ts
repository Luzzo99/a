interface SecretPattern {
  label: string;
  /** Its group, when there is one, is what comes before the secret. */
  pattern: RegExp;
  accept?: (match: string) => boolean;
}

function passesLuhn(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

const PATTERNS: SecretPattern[] = [
  {
    label: 'PRIVATE_KEY',
    pattern:
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|(?![\s\S]))/g,
  },
  { label: 'JWT', pattern: /(^|[^\w-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b/g },
  { label: 'API_KEY', pattern: /\b(?:sk|pk|rk)[-_](?:[A-Za-z0-9]+[-_])*[A-Za-z0-9_-]{16,}\b/g },
  { label: 'API_KEY', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'API_KEY', pattern: /\bAIza[\w-]{35}\b/g },
  { label: 'API_KEY', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { label: 'API_KEY', pattern: /\bxox[abprs]-[\w-]{10,}\b/g },
  // Of a computer and of the shortcut of Siri, where it can stand right before the question.
  { label: 'TOKEN', pattern: /jv[cs]_[\w-]{20,}/g },
  { label: 'TOKEN', pattern: /\bBearer\s+[\w.~+/-]{16,}=*/gi },
  { label: 'CARD', pattern: /\b(?:\d[ -]?){12,18}\d\b/g, accept: passesLuhn },
  {
    label: 'PASSWORD',
    pattern: /\b(?:password|passwd|pwd|passcode|pin)\b\s*(?:[:=]|è|e'|is)\s*["']?[^\s"',;]{4,}/gi,
  },
  {
    // "La password della banca è Gatto!2024". Without digits or symbols it must end the sentence:
    // "la password del wifi è scritta sul frigo" is not a secret.
    label: 'PASSWORD',
    pattern:
      /\b(?:password|passcode)(?:\s+[\p{L}\p{N}'’.-]{1,30}){1,5}?\s*(?:[:=]|\s(?:è|e'|is)\s)\s*["'“]?(?:(?=[^\s"',;]*[\d!@#$%^&*_+=-])[^\s"',;]{4,}|[^\s"',;.!?]{4,}(?=\s*(?:$|[.,;!?\n])))/giu,
  },
  {
    label: 'CODE',
    pattern:
      /\b(?:pin|puk|cvv|cvc|codice (?:segreto|di sicurezza|di accesso))\b(?:\s+[\p{L}'’.-]{1,30}){0,5}?\s*(?:(?:[:=]|è|e'|is)\s*)?\d{3,8}\b/giu,
  },
];

/** What can only be a credential, whatever is around it. */
const CREDENTIALS = new Set(['PRIVATE_KEY', 'JWT', 'API_KEY', 'TOKEN']);
const CREDENTIAL_PATTERNS = PATTERNS.filter(({ label }) => CREDENTIALS.has(label));

/** Replaces credentials and card numbers so they do not reach logs or long-term memory. */
export function redactSecrets(text: string): string {
  return replaceAll(text, PATTERNS);
}

/**
 * Replaces only what cannot be anything else. In the code of a program `password: string` is not a
 * secret, and changing it would make the code wrong.
 */
export function redactCredentials(text: string): string {
  return replaceAll(text, CREDENTIAL_PATTERNS);
}

function replaceAll(text: string, patterns: readonly SecretPattern[]): string {
  let result = text;
  for (const { label, pattern, accept } of patterns) {
    result = result.replace(pattern, (match, before: unknown) =>
      accept && !accept(match)
        ? match
        : `${typeof before === 'string' ? before : ''}[${label} RIMOSSO]`,
    );
  }
  return result;
}

export function containsSecret(text: string): boolean {
  return redactSecrets(text) !== text;
}
