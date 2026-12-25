import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ApiClient, type HttpFetch } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterEach, beforeEach } from 'vitest';
import type { Harness, TestUser } from '../../apps/backend/tests/support/harness';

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

/** Whoever is given back can go on for hours: an access lasts less than some of these trials. */
export function lasting(server: Harness, user: TestUser): TestUser {
  let { tokens } = user;
  const accessToken = async () => {
    if (Date.parse(tokens.accessTokenExpiresAt) - Date.now() < 60_000) {
      const { refreshToken } = tokens;
      ({ tokens } = await server.client().call(API.refresh, { body: { refreshToken } }));
    }
    return tokens.accessToken;
  };
  const options = { baseUrl: () => server.url, fetch: fetch as unknown as HttpFetch };
  return { ...user, api: new ApiClient({ ...options, accessToken }) };
}

/**
 * The key that goes from a field to the next. The keyboard changes too, and what is typed meanwhile
 * can end up in another order.
 */
export const next: Step[] = [{ pressKey: 'Enter' }, { waitForAnimationToEnd: { timeout: 3_000 } }];

/** A letter of the keyboard of an iPhone, which is on the screen as long as the keyboard is open. */
export const LETTER = 'q';
/**
 * Touches a field whose keyboard should have stayed open: only if it has closed, not in the instant in which
 * another takes its place. `Device.missing` tells whether it was needed, by the letter that was looked for.
 */
export const reopen = (field: string, letter = LETTER): Step => {
  const ifClosed = (...commands: Step[]): Step => ({
    runFlow: { when: { notVisible: letter }, commands },
  });
  const back = { visible: letter, timeout: 20_000, optional: true };
  return ifClosed({ extendedWaitUntil: back }, ifClosed({ tapOn: field }));
};

/** Writes in the field in use, and once more if some keys went lost or arrived in another order. */
export const write = (text: string, field: string): Step[] => {
  const written = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const again: Step[] = [{ tapOn: field }, { eraseText: text.length + 10 }, { inputText: text }];
  return [
    { inputText: text },
    { runFlow: { when: { notVisible: written }, commands: again } },
    { extendedWaitUntil: { visible: written, timeout: 20_000 } },
  ];
};

/**
 * Touches the keys on the screen of an iPhone, as people do. What a program types comes instead from a
 * keyboard attached to the phone: iOS can close its own meanwhile, and lose the rest. The second letter must
 * differ from the first, which is also the name of a field that holds nothing else.
 */
export function touch(text: string): Step[] {
  let letters = true;
  return [...text].flatMap((key) => {
    const isLetter = /[a-z]/.test(key);
    const others = { tapOn: isLetter ? 'lettere|letters' : 'cifre|numbers' };
    const steps = isLetter === letters ? [{ tapOn: key }] : [others, { tapOn: key }];
    letters = isLetter;
    return steps;
  });
}

interface Element {
  attributes?: Record<string, string>;
  children?: Element[];
}

/** What a phone tells to those who cannot see the screen, one element a line. */
function describe(screen: Element): string {
  const lines: string[] = [];
  const visit = ({ attributes = {}, children = [] }: Element) => {
    const { accessibilityText, text, hintText, value, bounds, focused } = attributes;
    const words = [accessibilityText, text, hintText, value].filter(Boolean);
    const place = `${bounds ?? ''}${focused === 'true' ? ' (current)' : ''}`;
    if (words.length > 0) lines.push(`${place} ${[...new Set(words)].join(' | ')}`);
    children.forEach(visit);
  };
  visit(screen);
  return lines.join('\n').slice(0, 8_000);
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
      const log = this.kept(name, 'maestro.log');
      const last = log ? readFileSync(log, 'utf8').split('\n').slice(-40).join('\n') : '';
      const report = `${name}\n${String(error)}\n${last}\n${await this.look()}`;
      // A busy computer can lose the last things printed by a program that ends.
      writeFileSync(join(RESULTS, `${name}-failed.txt`), `${report}\n`);
      throw new Error(report);
    }
  }

  /**
   * Gives back what it printed. That goes to a file, because a pipe would stay open as long as what it
   * leaves running on an iPhone.
   */
  private async maestro(command: string, ...options: string[]): Promise<string> {
    // It takes minutes to start: it is left there for the next time.
    if (this.platform === 'ios') options.unshift('--no-reinstall-driver');
    const [printed, complained] = ['printed.txt', 'complained.txt'].map((file) =>
      join(RESULTS, file),
    ) as [string, string];
    const files = [openSync(printed, 'w'), openSync(complained, 'w')] as const;
    const tool = spawn('maestro', [command, ...options], {
      cwd: RESULTS,
      stdio: ['ignore', ...files],
      timeout: LIMIT,
      env: {
        ...process.env,
        MAESTRO_CLI_NO_ANALYTICS: '1',
        MAESTRO_DISABLE_UPDATE_CHECK: 'true',
      },
    });
    const [code, signal] = (await once(tool, 'exit')) as [number | null, string | null];
    files.forEach(closeSync);
    const output = readFileSync(printed, 'utf8');
    if (code === 0) return output;
    const complaint = readFileSync(complained, 'utf8').slice(-2_000);
    throw new Error(`${signal ?? `code ${code}`}\n${output.slice(-4_000)}\n${complaint}`);
  }

  /** Where Maestro leaves the pictures and the log of what `use` was asked to do. */
  private details(name: string): string {
    return join(RESULTS, `${name}-details`);
  }

  /** A file that Maestro has kept, in a folder of its own named after the time. */
  private kept(name: string, end: string): string | undefined {
    const details = this.details(name);
    if (!existsSync(details)) return undefined;
    const paths = readdirSync(details, { recursive: true, encoding: 'utf8' });
    const path = paths.find((each) => basename(each).endsWith(end));
    return path && join(details, path);
  }

  /** Waits until the steps of `name`, which are still going on, have taken that picture. */
  async pictured(name: string, picture: string, steps: Promise<void>): Promise<void> {
    let over = false;
    const end = () => void (over = true);
    steps.then(end, end);
    while (!over && !this.kept(name, `${picture}.png`)) await sleep(500);
    // Fails for the same reason as they did.
    if (over) await steps;
  }

  /** All that can be known of this moment: a picture of an iPhone does not show the keys of a password. */
  async look(): Promise<string> {
    const screen = await this.maestro('hierarchy')
      .then((output) => describe(JSON.parse(output.slice(output.indexOf('{'))) as Element))
      .catch(String);
    const log = this.platform === 'ios' ? await this.keyboardLog().catch(String) : '';
    return `On the screen:\n${screen}\n${log && `What the iPhone wrote about its keyboard:\n${log}`}`;
  }

  /**
   * Whether the steps of `name`, which are over, did not see something optional on the screen of an iPhone.
   * Tells what was there instead, and what the iPhone wrote about its keyboard in the minute before.
   */
  async missing(name: string, text: string): Promise<boolean> {
    const file = this.kept(name, `-assertCondition-${text}.json`);
    if (!file) return false;
    const screen = describe(JSON.parse(readFileSync(file, 'utf8')) as Element);
    const log = await this.keyboardLog(statSync(file).mtime, 60).catch(String);
    process.stdout.write(`\n===== Without «${text}» in ${name}\n${screen}\n${log}\n`);
    return true;
  }

  /**
   * What an iPhone wrote in its log about touches, fields and keyboards in the seconds before a moment. A
   * touch that arrives late, or an app that does not answer, can be told from here.
   */
  private async keyboardLog(until = new Date(), seconds = 240): Promise<string> {
    const about = [
      'keyboard',
      'responder',
      'autofill',
      'inputview',
      'dispatch of UIEvent',
      'hang detected',
    ]
      .flatMap((word) => [`eventMessage CONTAINS[c] "${word}"`, `category CONTAINS[c] "${word}"`])
      .join(' OR ');
    const app = 'process CONTAINS "JARVIS" AND NOT (subsystem CONTAINS "xctest")';
    const minutes = Math.ceil((Date.now() - until.getTime()) / 60_000 + seconds / 60);
    const { stdout } = await run(
      'xcrun',
      [
        ...['simctl', 'spawn', 'booted', 'log', 'show', '--last', `${minutes}m`],
        ...['--style', 'compact', '--info', '--predicate', `${app} AND (${about})`],
      ],
      { maxBuffer: 1e8, timeout: 300_000 },
    );
    // Written as in the log: 2026-12-25 09:00:38.
    const [from, to] = [until.getTime() - seconds * 1_000, until.getTime()].map((time) =>
      new Date(time).toLocaleString('sv-SE'),
    ) as [string, string];
    let inside = false;
    const lines = stdout.split('\n').filter((line) => {
      const time = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.exec(line)?.[0];
      if (time) inside = time >= from && time <= to;
      return inside;
    });
    return lines
      .slice(-240)
      .map((line) => line.slice(0, 280))
      .join('\n');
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

  /** Opens an address on an iPhone, which can be too busy to tell in time that it did. */
  async open(address: string): Promise<void> {
    await run('xcrun', ['simctl', 'openurl', 'booted', address]).catch((error: unknown) => {
      process.stdout.write(`${String(error)}\n`);
    });
  }

  /** The kind of text that the fields in use have asked for to the keyboard of an Android phone. */
  async inputTypes(): Promise<number[]> {
    const state = await this.shell('dumpsys input_method');
    return [...state.matchAll(/inputType=0x([0-9a-f]+)/g)].map(([, type = '']) =>
      Number.parseInt(type, 16),
    );
  }

  /** Has the phone write larger: as much as an app follows, or as usual. */
  async enlarge(larger: boolean): Promise<void> {
    if (this.platform === 'android') {
      await this.shell(`settings put system font_scale ${larger ? 2 : 1}`);
      return;
    }
    const size = larger ? 'accessibility-extra-large' : 'large';
    await run('xcrun', ['simctl', 'ui', 'booted', 'content_size', size]);
  }

  /** Runs a command on the Android phone. */
  async shell(...command: string[]): Promise<string> {
    return (await run('adb', ['shell', ...command])).stdout;
  }
}
