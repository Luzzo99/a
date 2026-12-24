// Looks for credentials in the files of the repository, before they leave this computer.
//   node scripts/scan-secrets.mjs            every file known to git
//   node scripts/scan-secrets.mjs a.txt b    only these files
// A made-up value that looks real, as in a test, is allowed with this comment on the same line:
// secret-scan: allow
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const PATTERNS = {
  'chiave OpenAI': /\bsk-(?:proj-|svcacct-|admin-)?[\w-]{32,}/,
  'chiave Anthropic': /\bsk-ant-[\w-]{20,}/,
  'chiave Google': /\bAIza[\w-]{35}/,
  'segreto OAuth di Google': /\bGOCSPX-[\w-]{20,}/,
  'token GitHub': /\b(?:gh[pousr]_\w{36,}|github_pat_\w{60,})/,
  'chiave AWS': /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  'token Slack': /\bxox[abprs]-[\w-]{20,}/,
  'token Expo o npm': /\b(?:npm_\w{36}|expo_[\w-]{30,})/,
  'chiave privata': /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s*(?:\\n)?[\w+/=]{40}/,
  'password in un indirizzo':
    /\b(?:postgres(?:ql)?|rediss?|smtps?|mongodb(?:\+srv)?|https?):\/\/[^\s:/@'"`${}]*:(?!\$|password@)[^\s:/@'"`${}]{8,}@/,
  'valore segreto assegnato':
    /\b(?:JWT_SECRET|ENCRYPTION_KEYS|BACKUP_PASSPHRASE|METRICS_TOKEN|\w+_(?:PASSWORD|SECRET))\s*[=:]\s*['"]?(?:k\d+:)?[A-Za-z0-9+/=]{32,}/,
};
const FORBIDDEN_FILES =
  /^(?:\.env(?:\..+)?|google-services\.json|GoogleService-Info\.plist|service-account.*\.json|.*\.(?:p8|p12|pem|jks|keystore|mobileprovision))$/;
const ALLOWED_FILES = new Set(['.env.example']);
const ALLOWED = 'secret-scan: allow';
const MAX_BYTES = 2_000_000;

const files =
  process.argv.length > 2
    ? process.argv.slice(2)
    : execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean);

const found = [];
for (const file of files) {
  const name = basename(file);
  if (FORBIDDEN_FILES.test(name) && !ALLOWED_FILES.has(name)) {
    found.push(`${file}: un file con credenziali non deve stare nel repository`);
    continue;
  }
  // A file deleted but not yet committed is still in the list.
  const size = statSync(file, { throwIfNoEntry: false })?.size;
  if (size === undefined || size > MAX_BYTES) continue;
  const text = readFileSync(file, 'utf8');
  if (text.includes('\0')) continue;
  for (const [kind, pattern] of Object.entries(PATTERNS)) {
    for (const { index } of text.matchAll(new RegExp(pattern, 'g'))) {
      const start = text.lastIndexOf('\n', index) + 1;
      const end = text.indexOf('\n', index);
      if (text.slice(start, end < 0 ? undefined : end).includes(ALLOWED)) continue;
      // Never the value: this report ends up in logs that others can read.
      found.push(`${file}:${text.slice(0, index).split('\n').length}: ${kind}`);
    }
  }
}

if (found.length > 0) {
  process.stderr.write(`Possibili segreti nel codice:\n  ${found.join('\n  ')}\n`);
  process.exit(1);
}
process.stdout.write(`Nessun segreto in ${files.length} file\n`);
