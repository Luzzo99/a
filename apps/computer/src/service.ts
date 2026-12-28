import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backoffDelay, isAppError, sleep, type ApiClient } from '@jarvis/shared';
import {
  API,
  type ComputerCommand,
  type ComputerOperations,
  type ComputerProfile,
} from '@jarvis/types';
import { Bin } from './bin';
import type { ClaudeRun } from './claude';
import { openDoor } from './control';
import { Files } from './files';
import { Folders } from './folders';
import { Repositories } from './git';
import { clientOf, LinkFile, type Link } from './link';
import type { Log } from './log';
import { WINDOWS, type Places } from './places';
import { PolicyFile, type Policy } from './policy';
import { sweep } from './processes';
import { Programs } from './programs';
import { Requests } from './requests';
import { SecretFiles } from './secret-files';
import { Snapshots } from './snapshots';
import { scriptsOf, Tasks } from './tasks';

declare const JARVIS_VERSION: string | undefined;
/** Written by the build. */
export const VERSION = typeof JARVIS_VERSION === 'string' ? JARVIS_VERSION : 'sviluppo';

/** The server forgets a computer that says nothing for a minute. */
const PRESENCE_MS = 25_000;
const CLEAN_UP_MS = 12 * 3_600_000;
const NOTHING: ComputerOperations = { write: false, commands: false, claude: false, push: false };

export function accountName(): string {
  return os.userInfo().username;
}

function systemName(): string {
  if (WINDOWS) return os.version();
  try {
    const name = /^PRETTY_NAME="?([^"\n]+)/m.exec(readFileSync('/etc/os-release', 'utf8'))?.[1];
    if (name) return name;
  } catch {
    // Not a Linux distribution.
  }
  return `${os.type()} ${os.release()}`;
}

const PLATFORMS: Partial<Record<NodeJS.Platform, ComputerProfile['platform']>> = {
  win32: 'windows',
  darwin: 'macos',
};

export const isIsolated = (policy: Policy) =>
  policy.account !== null && policy.account.toLowerCase() === accountName().toLowerCase();

export async function profileOf(rules: PolicyFile, programs: Programs): Promise<ComputerProfile> {
  let policy: Policy | null = null;
  try {
    policy = rules.read();
  } catch {
    // Rules that cannot be read allow nothing.
  }
  return {
    version: VERSION,
    platform: PLATFORMS[process.platform] ?? 'linux',
    system: systemName(),
    account: accountName(),
    isolated: policy !== null && isIsolated(policy),
    folders: policy?.folders ?? [],
    operations: policy?.operations ?? NOTHING,
    programs: await programs.list(),
  };
}

export interface ServiceStatus {
  connected: boolean;
  tasks: number;
  /** As its own account sees this computer. */
  profile: ComputerProfile;
}

export interface ServiceOptions {
  places: Places;
  hook: ClaudeRun['hook'];
  log: Log;
  presenceMs?: number;
  pace?: number;
}

/** Keeps this computer linked: opens the channel, does what is asked, and starts again when it falls. */
export class Service {
  private readonly rules: PolicyFile;
  private readonly links: LinkFile;
  private readonly programs: Programs;
  private readonly folders: Folders;
  private readonly secrets: SecretFiles;
  private readonly bin: Bin;
  private readonly snapshots: Snapshots;
  private tasks: Tasks | null = null;
  private connected = false;

  constructor(private readonly options: ServiceOptions) {
    const { places } = options;
    this.rules = new PolicyFile(places.policy);
    const policy = () => this.rules.read();
    this.links = new LinkFile(places.state);
    this.programs = new Programs(policy);
    this.folders = new Folders(policy);
    this.secrets = new SecretFiles(() => policy().secretFiles);
    this.bin = new Bin(path.join(places.state, 'cestino'));
    this.snapshots = new Snapshots(path.join(places.state, 'copie'));
  }

  async run(signal: AbortSignal): Promise<void> {
    const { places, log } = this.options;
    const door = await openDoor(places, (request) => {
      if (request === 'stop') return { stopped: this.tasks?.stopAll() ?? 0 };
      return this.status();
    });
    log.write(`avviato, versione ${VERSION}`);
    const cleaning = setInterval(() => void this.cleanUp(), CLEAN_UP_MS);
    try {
      // What an earlier run has left behind would be seen by nobody.
      await this.tidy();
      void this.cleanUp();
      while (!signal.aborted) {
        const link = this.links.read();
        if (link) await this.serve(link, signal);
        else await sleep(3_000, signal).catch(() => undefined);
      }
    } finally {
      clearInterval(cleaning);
      door.close();
      log.write('fermato');
    }
  }

  private async status(): Promise<ServiceStatus> {
    return {
      connected: this.connected,
      tasks: this.tasks?.running.length ?? 0,
      profile: await profileOf(this.rules, this.programs),
    };
  }

  private async cleanUp(): Promise<void> {
    try {
      await this.bin.cleanUp();
      await this.snapshots.cleanUp();
    } catch {
      this.options.log.write('pulizia non riuscita');
    }
  }

  /** The account of JARVIS runs only what JARVIS has started. */
  private async tidy(): Promise<void> {
    try {
      const policy = this.rules.read();
      if (policy.account && isIsolated(policy)) await sweep(policy.account);
    } catch {
      this.options.log.write('i programmi rimasti accesi non si sono potuti chiudere');
    }
  }

  private async serve(link: Link, signal: AbortSignal): Promise<void> {
    const { places, hook, log, pace } = this.options;
    const api = clientOf(link);
    const tasks = new Tasks({
      policy: () => this.rules.read(),
      folders: this.folders,
      secrets: this.secrets,
      snapshots: this.snapshots,
      scripts: scriptsOf(places.state),
      home: path.dirname(places.policy),
      hook,
      deliver: (id, report) => api.call(API.reportTask, { params: { id }, body: report }),
      tidy: () => this.tidy(),
      log,
      ...(pace === undefined ? {} : { pace }),
    });
    this.tasks = tasks;
    const requests = new Requests({
      folders: this.folders,
      files: new Files(this.folders, this.secrets, this.bin),
      repositories: new Repositories(this.folders, this.secrets, () => this.rules.read()),
      tasks,
    });
    const obey = (command: ComputerCommand): void => {
      switch (command.type) {
        case 'ready':
          this.connected = true;
          log.write('collegato');
          break;
        case 'request':
          void answer(command);
          break;
        case 'task':
          tasks.start(command.id, command.work);
          break;
        case 'stop':
          tasks.stop(command.id);
          break;
        case 'stop_all':
          tasks.stopAll();
          break;
      }
    };
    const answer = async ({ id, kind, input }: Extract<ComputerCommand, { type: 'request' }>) => {
      const body = await requests.answer(kind, input);
      await api
        .call(API.answerRequest, { params: { id }, body })
        // The server may have stopped waiting, and nobody else needs the answer.
        .catch(() => undefined);
    };

    try {
      let attempt = 0;
      while (!signal.aborted) {
        attempt += 1;
        const opened = Date.now();
        const ended = await this.follow(api, tasks, obey, signal);
        if (this.connected) log.write('collegamento caduto');
        this.connected = false;
        if (ended === 'removed') {
          // In the meantime somebody may have linked it again.
          if (this.links.read()?.token === link.token) this.links.forget();
          log.write('scollegato dall’app');
          return;
        }
        // Somebody has linked this computer again, perhaps to another server.
        if (this.links.read()?.token !== link.token) return;
        // One that has lasted starts again at once.
        if (Date.now() - opened > 60_000) attempt = 1;
        await sleep(backoffDelay(attempt, 1_000, 30_000), signal).catch(() => undefined);
      }
    } finally {
      tasks.close();
      this.tasks = null;
    }
  }

  /** Stays on the channel until it falls. */
  private async follow(
    api: ApiClient,
    tasks: Tasks,
    obey: (command: ComputerCommand) => void,
    signal: AbortSignal,
  ): Promise<'fallen' | 'removed'> {
    const channel = new AbortController();
    const close = () => channel.abort();
    signal.addEventListener('abort', close, { once: true });
    let removed = false;
    const check = (error: unknown) => {
      if (!isAppError(error) || error.status !== 401) return;
      removed = true;
      close();
    };
    const presence = setInterval(() => {
      void profileOf(this.rules, this.programs)
        .then((profile) => api.call(API.confirmPresence, { body: { profile } }))
        .then(({ connected }) => {
          if (!connected && this.connected) close();
        })
        .catch(check);
    }, this.options.presenceMs ?? PRESENCE_MS);
    try {
      const profile = await profileOf(this.rules, this.programs);
      await api.stream(
        API.followCommands,
        obey,
        { body: { profile, running: tasks.running } },
        { signal: channel.signal },
      );
    } catch (error) {
      check(error);
    } finally {
      clearInterval(presence);
      signal.removeEventListener('abort', close);
    }
    return removed ? 'removed' : 'fallen';
  }
}
