import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

const MOST_BYTES = 1_000_000;

/** What happened and when. Never what is in it: no commands, no texts, no keys. */
export class Log {
  constructor(
    readonly file: string,
    private readonly echo: ((line: string) => void) | null = null,
  ) {}

  write(message: string): void {
    const line = `${new Date().toISOString()} ${message}\n`;
    this.echo?.(line);
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      if (sizeOf(this.file) > MOST_BYTES) renameSync(this.file, `${this.file}.old`);
      appendFileSync(this.file, line, { mode: 0o600 });
    } catch {
      // A full disk is no reason to stop working.
    }
  }
}

function sizeOf(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}
