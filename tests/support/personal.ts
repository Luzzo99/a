import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Person } from './person';
import { freePort, PROGRAM } from './server';

/**
 * The server of one person on their own computer: the compiled program, with the settings of
 * production in a file and no other service.
 */
export class PersonalServer extends Person {
  /** Spaces and accents are common in the names of the folders of a person. */
  readonly home = mkdtempSync(join(tmpdir(), 'jarvis è mio '));
  readonly data = join(this.home, 'dati');
  readonly logFile = join(this.home, 'registro', 'server.log');
  /** What it has written in the terminal. */
  output = '';
  private readonly settings = join(this.home, 'impostazioni.env');
  private process: ChildProcess | null = null;

  static async prepare(more: Record<string, string> = {}): Promise<PersonalServer> {
    if (!existsSync(PROGRAM)) {
      throw new Error('The compiled server is missing: pnpm --filter @jarvis/backend build');
    }
    const port = await freePort();
    const server = new PersonalServer(`http://localhost:${port}`);
    const settings = {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: server.url,
      MAX_ACCOUNTS: '1',
      AI_PROVIDER: 'demo',
      JWT_SECRET: randomBytes(48).toString('base64url'),
      ENCRYPTION_KEYS: `k1:${randomBytes(32).toString('base64')}`,
      DATA_DIR: server.data,
      LOG_FILE: server.logFile,
      ...more,
    };
    const lines = Object.entries(settings).map(([name, value]) => `${name}='${value}'`);
    writeFileSync(server.settings, lines.join('\n'));
    return server;
  }

  private get args(): string[] {
    return ['--enable-source-maps', PROGRAM, `--settings=${this.settings}`];
  }

  /** Starts it, or tells why it does not. */
  async run(): Promise<void> {
    const code = await this.start();
    if (code !== null) {
      throw new Error(`The server has ended with ${code}:\n${this.output}\n${this.log}`);
    }
  }

  /** The exit code when it ends by itself instead of answering. */
  async start(): Promise<number | null> {
    const { PATH, SystemRoot, TEMP } = process.env;
    this.output = '';
    const child = spawn(process.execPath, this.args, {
      // The last one is of another program: what is written in the settings counts more.
      env: { PATH, SystemRoot, TEMP, PORT: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => (this.output += chunk.toString()));
    }
    for (let turn = 0; turn < 300; turn += 1) {
      if (child.exitCode !== null) return child.exitCode;
      const answer = await fetch(`${this.url}/health/ready`).catch(() => null);
      if (answer?.ok && child.exitCode === null) {
        this.process ??= child;
        return null;
      }
      await sleep(100);
    }
    child.kill('SIGKILL');
    throw new Error(`The server does not answer:\n${this.output}\n${this.log}`);
  }

  get running(): boolean {
    return this.process !== null && this.process.exitCode === null && !this.process.signalCode;
  }

  /** Waits until it has ended by itself. */
  async ended(): Promise<number | null> {
    const child = this.process;
    if (!child) return null;
    if (this.running) await new Promise((resolve) => child.once('exit', resolve));
    this.process = null;
    return child.exitCode;
  }

  /** As when the power goes away, for the program. */
  async kill(): Promise<void> {
    this.process?.kill('SIGKILL');
    await this.ended();
  }

  /** What a command says in the terminal, and whether it has succeeded. */
  command(...words: string[]): Promise<{ text: string; code: number }> {
    return new Promise((resolve) => {
      execFile(process.execPath, [...this.args, ...words], (error, stdout, stderr) =>
        resolve({ text: stdout + stderr, code: error ? Number(error.code) : 0 }),
      );
    });
  }

  get log(): string {
    return existsSync(this.logFile) ? readFileSync(this.logFile, 'utf8') : '';
  }

  async close(): Promise<void> {
    await this.kill();
    rmSync(this.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
