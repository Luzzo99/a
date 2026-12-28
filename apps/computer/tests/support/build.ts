import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The program as it is on a PC: the tests that start it need it in one file. */
export default function build(): void {
  const script = fileURLToPath(new URL('../../scripts/build.mjs', import.meta.url));
  execFileSync(process.execPath, [script], { stdio: 'inherit' });
}
