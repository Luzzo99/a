import { closeSync, mkdirSync, openSync, renameSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

const LONGEST_BYTES = 5_000_000;
/** The old ones, from the last. */
const KEPT = 3;

/** What a server without a terminal writes. When the file is long it becomes the old one. */
export class LogFile {
  private file: number | null = null;
  private size = 0;

  constructor(
    private readonly path: string,
    private readonly longest = LONGEST_BYTES,
  ) {}

  write(line: string): void {
    try {
      if (this.file !== null && this.size > this.longest) this.turn();
      this.file ??= this.open();
      this.size += writeSync(this.file, line);
    } catch {
      // A full disk is no reason to stop working.
    }
  }

  close(): void {
    if (this.file !== null) closeSync(this.file);
    this.file = null;
  }

  private open(): number {
    mkdirSync(dirname(this.path), { recursive: true });
    const file = openSync(this.path, 'a', 0o600);
    this.size = statSync(this.path).size;
    return file;
  }

  private turn(): void {
    this.close();
    try {
      for (let age = KEPT - 1; age > 0; age -= 1) {
        const old = `${this.path}.${age}`;
        if (statSync(old, { throwIfNoEntry: false })) renameSync(old, `${this.path}.${age + 1}`);
      }
      renameSync(this.path, `${this.path}.1`);
    } catch {
      // Somebody is reading it, on Windows: it goes on, and tries again later.
      this.file = this.open();
      this.size = 0;
    }
  }
}
