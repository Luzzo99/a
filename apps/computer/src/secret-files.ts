import path from 'node:path';
import { AppError } from '@jarvis/shared';

/** Files made to hold keys and passwords: what is in them never leaves the computer. */
const NAMES = [
  '.env',
  '.env.*',
  '*.env',
  '*.pem',
  '*.key',
  '*.pfx',
  '*.p12',
  '*.jks',
  '*.keystore',
  '*.kdbx',
  '*.ppk',
  '*.ovpn',
  '*.tfstate',
  '*.tfvars',
  'id_rsa*',
  'id_dsa*',
  'id_ecdsa*',
  'id_ed25519*',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '_netrc',
  '.git-credentials',
  '.htpasswd',
  '.dockercfg',
  'credentials',
  'credentials.json',
  '.credentials.json',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml',
  'service-account*.json',
];
const HARMLESS = ['.env.example', '.env.sample', '.env.template', '.env.dist', '*.pub'];
const FOLDERS = ['.ssh', '.aws', '.azure', '.gnupg', '.kube'];

/** `*` stands for any part of a name, `?` for one letter. */
export function patternOf(glob: string): RegExp {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*+/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 'i');
}

const NAME_PATTERNS = NAMES.map(patternOf);
const HARMLESS_PATTERNS = HARMLESS.map(patternOf);

export class SecretFiles {
  constructor(private readonly more: () => readonly string[] = () => []) {}

  includes(file: string): boolean {
    const parts = file.split(/[\\/]+/);
    const name = parts.at(-1) ?? '';
    if (parts.slice(0, -1).some((part) => FOLDERS.includes(part.toLowerCase()))) return true;
    if (HARMLESS_PATTERNS.some((pattern) => pattern.test(name))) return false;
    return [...NAME_PATTERNS, ...this.more().map(patternOf)].some((pattern) => pattern.test(name));
  }

  refuse(file: string): void {
    if (!this.includes(file)) return;
    throw new AppError(
      'forbidden',
      `${path.basename(file)} serve a custodire chiavi o password: il suo contenuto non esce dal computer`,
    );
  }

  /** Whether a command names one of them. */
  named(command: string): string | null {
    const words = command.match(/[^\s"'`=<>|;&()]+/g) ?? [];
    return words.find((word) => this.includes(word)) ?? null;
  }
}
