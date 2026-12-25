import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach } from 'vitest';

const run = promisify(execFile);

/** Pictures of the screens and what was asked to do, kept for who wants to look at them. */
const RESULTS = fileURLToPath(new URL('../results', import.meta.url));

/** What takes longer is stuck: less than a test may take, to tell where. */
const LIMIT = 35 * 60_000;

/** One instruction for Maestro: https://docs.maestro.dev/reference/commands-available */
export type Step = string | Record<string, unknown>;

/** Receives what the server writes in its log, and tells it when a test fails. */
export function watchServer(): (line: string) => void {
  let lines: string[] = [];
  beforeEach(() => {
    lines = [];
  });
  afterEach(({ task }) => {
    if (task.result?.state !== 'fail') return;
    process.stdout.write(`The server:\n${lines.slice(-80).join('')}\n`);
  });
  return (line) => void lines.push(line);
}

/**
 * The key that goes from a field to the next. The keyboard changes too, and what is typed meanwhile
 * can end up in another order.
 */
export const next: Step[] = [{ pressKey: 'Enter' }, { waitForAnimationToEnd: { timeout: 3_000 } }];

interface Element {
  attributes?: Record<string, string>;
  children?: Element[];
}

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
    const details = this.details(name);
    rmSync(details, { recursive: true, force: true });
    const file = join(RESULTS, `${name}.yaml`);
    // JSON is YAML too.
    writeFileSync(
      file,
      `${JSON.stringify({ appId: this.app })}\n---\n${JSON.stringify(steps, null, 2)}\n`,
    );
    try {
      await this.maestro('test', '--debug-output', details, file);
    } catch (error) {
      await this.photograph(`${name}-failed`).catch(() => undefined);
      const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
      const screen = await this.describe().catch(String);
      throw new Error(
        `${name}\n${stdout.slice(-4_000)}\n${stderr.slice(-2_000)}\nOn the screen:\n${screen}`,
        { cause: error },
      );
    }
  }

  private maestro(command: string, ...options: string[]) {
    // What it installs on an iPhone takes minutes to start: it is left there for the next time.
    if (this.platform === 'ios') options.unshift('--no-reinstall-driver');
    return run('maestro', [command, ...options], {
      cwd: RESULTS,
      timeout: LIMIT,
      env: {
        ...process.env,
        MAESTRO_CLI_NO_ANALYTICS: '1',
        MAESTRO_DISABLE_UPDATE_CHECK: 'true',
      },
      maxBuffer: 1e8,
    });
  }

  /** Where Maestro leaves the pictures and the log of what `use` was asked to do. */
  private details(name: string): string {
    return join(RESULTS, `${name}-details`);
  }

  /** Waits until the steps of `name`, which are still going on, have taken that picture. */
  async pictured(name: string, picture: string, steps: Promise<void>): Promise<void> {
    const details = this.details(name);
    // In a folder of its own, named after the time.
    const taken = () =>
      existsSync(details) &&
      readdirSync(details, { recursive: true, encoding: 'utf8' }).some(
        (path) => basename(path) === `${picture}.png`,
      );
    let over = false;
    const end = () => void (over = true);
    steps.then(end, end);
    while (!over && !taken()) await sleep(500);
    // Fails for the same reason as they did.
    if (over) await steps;
  }

  /** What the phone tells to those who cannot see the screen, one element a line. */
  private async describe(): Promise<string> {
    const { stdout } = await this.maestro('hierarchy');
    const lines: string[] = [];
    const visit = ({ attributes = {}, children = [] }: Element) => {
      const { accessibilityText, text, hintText, value, bounds } = attributes;
      const words = [accessibilityText, text, hintText, value].filter(Boolean);
      if (words.length > 0) lines.push(`${bounds ?? ''} ${[...new Set(words)].join(' | ')}`);
      children.forEach(visit);
    };
    visit(JSON.parse(stdout.slice(stdout.indexOf('{'))) as Element);
    return lines.join('\n').slice(0, 8_000);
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
