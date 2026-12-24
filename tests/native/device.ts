import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Pictures of the screens and what was asked to do, kept for who wants to look at them. */
const RESULTS = fileURLToPath(new URL('../results', import.meta.url));

/** One instruction for Maestro: https://docs.maestro.dev/reference/commands-available */
export type Step = string | Record<string, unknown>;

/** A phone, emulated or simulated, on which the compiled app is installed. */
export class Device {
  readonly platform: 'android' | 'ios';

  constructor(
    readonly app = 'app.jarvisultimate.dev',
    platform = process.env.NATIVE_PLATFORM,
  ) {
    if (platform !== 'android' && platform !== 'ios') {
      throw new Error('Choose the system in NATIVE_PLATFORM: android or ios');
    }
    this.platform = platform;
    mkdirSync(RESULTS, { recursive: true });
  }

  /** The address of a server on this computer, as the phone sees it. */
  reach(url: string): string {
    return this.platform === 'android' ? url.replace('127.0.0.1', '10.0.2.2') : url;
  }

  /** Uses the app as a person would. Fails at the first thing that is not on the screen. */
  async use(name: string, steps: Step[]): Promise<void> {
    const file = join(RESULTS, `${name}.yaml`);
    // JSON is YAML too.
    writeFileSync(
      file,
      `${JSON.stringify({ appId: this.app })}\n---\n${JSON.stringify(steps, null, 2)}\n`,
    );
    try {
      await run('maestro', ['test', '--debug-output', join(RESULTS, `${name}-details`), file], {
        cwd: RESULTS,
        env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1' },
        maxBuffer: 1e8,
      });
    } catch (error) {
      await this.photograph(`${name}-failed`).catch(() => undefined);
      const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
      throw new Error(`${name}\n${stdout.slice(-4_000)}\n${stderr.slice(-2_000)}`, {
        cause: error,
      });
    }
  }

  async photograph(name: string): Promise<void> {
    const file = join(RESULTS, `${name}.png`);
    if (this.platform === 'ios') {
      await run('xcrun', ['simctl', 'io', 'booted', 'screenshot', file]);
      return;
    }
    const { stdout } = await run('adb', ['exec-out', 'screencap', '-p'], {
      encoding: 'buffer',
      maxBuffer: 1e8,
    });
    writeFileSync(file, stdout);
  }

  /** Runs a command on the Android phone. */
  async shell(...command: string[]): Promise<string> {
    return (await run('adb', ['shell', ...command])).stdout;
  }
}
