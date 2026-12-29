import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { API, type Note, type Page } from '@jarvis/types';
import { EAR_MODEL_ID, MODEL_ID } from '@jarvis/voice-engine';
import { earFiles, humFiles } from '@jarvis/voice-engine/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerStatus } from '../../apps/backend/src/commands';
import { codeOf, stepAt } from '../../apps/backend/src/security/one-time-codes';
import { humSeconds, secondsOf, wavOf } from '../../apps/backend/tests/support/voice';
import { PersonalServer } from '../support/personal';

const windows = process.platform === 'win32';

/** The server of one person, on their computer, with nothing else installed. */
describe('the server of one person', () => {
  let server: PersonalServer;
  const copies = () => readdirSync(join(server.data, 'backups')).sort();
  const statusOf = async () => {
    const { text, code } = await server.command('status', '--json');
    expect(code, text).toBe(0);
    return JSON.parse(text) as ServerStatus;
  };
  const addNote = (text: string) => server.api.call(API.createNote, { body: { text } });
  const notes = async () => {
    const texts: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<Note> = await server.api.call(API.listNotes, {
        query: { limit: 100, ...(cursor && { cursor }) },
      });
      texts.push(...page.items.map(({ text }) => text));
      cursor = page.nextCursor;
    } while (cursor);
    return texts;
  };
  const notices = async () => (await server.api.call(API.listNotifications, { query: {} })).items;

  beforeAll(async () => {
    server = await PersonalServer.prepare();
    await server.run();
    await server.signUp();
  });
  afterAll(() => server.close());

  it('says how it is to who asks from inside the computer', async () => {
    expect(await statusOf()).toMatchObject({
      address: server.url,
      ai: 'demo',
      account: 'Anna',
      computers: 0,
      data: { folder: join(server.data, 'pglite') },
    });
    const { text } = await server.command('status');
    expect(text).toContain('JARVIS 0.1.0 è in funzione');
    expect(text).toContain('Account: Anna');
  });

  it('does not let a second server use the same data', async () => {
    // Without a command the program is the server.
    const { text, code } = await server.command();
    expect(code).toBe(1);
    expect(text).toContain('JARVIS è già in funzione');
    expect(server.running).toBe(true);
  });

  it('refuses to work in production without PostgreSQL for more than one person', async () => {
    const other = await PersonalServer.prepare({ MAX_ACCOUNTS: '2' });
    expect(await other.start()).toBe(1);
    expect(other.output).toContain('MAX_ACCOUNTS=1');
    // Nobody reads the terminal of a service.
    expect(other.log).toContain('MAX_ACCOUNTS=1');
    await other.close();
  });

  it('says what is wrong when its settings are not there', async () => {
    const other = await PersonalServer.prepare();
    rmSync(other.home, { recursive: true });
    const { text, code } = await other.command('status');
    expect(code).toBe(1);
    expect(text).toMatch(/^Il file delle impostazioni non c'è: .*impostazioni\.env\n$/);
  });

  it('gives the program for a PC, and who installs it', async () => {
    const get = async (name: string) => {
      const answer = await fetch(`${server.url}/computer/${name}`);
      expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      return answer.text();
    };
    expect(await get('install.ps1')).toContain('# JARVIS on a computer with Windows');
    const program = join(server.home, 'jarvis-computer.mjs');
    writeFileSync(program, await get('jarvis-computer.mjs'));
    expect(execFileSync(process.execPath, [program, 'version'], { encoding: 'utf8' })).toBe(
      '0.1.0\n',
    );
  });

  it('gives a code that links a computer', async () => {
    const { text } = await server.command('code', '--json');
    const { code } = JSON.parse(text) as { code: string };
    const linked = await server.api.call(API.linkComputer, {
      body: {
        code,
        name: 'MSI',
        profile: {
          version: '0.1.0',
          platform: 'windows',
          system: 'Windows 11',
          account: 'jarvis',
          isolated: true,
          folders: [],
          operations: { write: true, commands: true, claude: true, push: false },
          programs: {
            shell: 'powershell',
            git: null,
            claude: null,
            claudeReady: false,
            node: null,
            python: null,
            dotnet: null,
          },
        },
      },
    });
    expect(linked.owner).toBe('Anna');
    expect(await statusOf()).toMatchObject({ computers: 1 });
  });

  it('answers the shortcut of an iPhone, and writes neither its key nor what it is asked', async () => {
    const { path } = await server.api.call(API.createSiri);
    const ask = async (question: string) => {
      const answer = await fetch(server.url + path, { method: 'POST', body: question });
      expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      return answer.text();
    };
    expect(await ask('Mi senti?')).toContain('Ha detto: «Mi senti?»');
    expect(await ask('Quanto pesa un ippopotamo?')).not.toBe('');
    await expect.poll(() => server.log).toContain('"outcome":"trial"');
    expect(server.log).not.toContain(path.split('jvs_')[1]);
    expect(server.log).not.toContain('ippopotamo');
  });

  it('tells later what a phone was waiting for when it was killed', async () => {
    const { path } = await server.api.call(API.createSiri);
    const ask = async (question: string) =>
      (await fetch(server.url + path, { method: 'POST', body: question })).text();
    await ask('Mi senti?');
    // Without a model an answer repeats the question, and a long one takes a second and a half.
    const question = `Quanto pesa un ippopotamo ${'molto '.repeat(60)}grande?`;
    const cutOff = ask(question).catch(() => null);
    await expect
      .poll(async () => {
        const { items } = await server.api.call(API.listConversations, { query: {} });
        return items[0]?.lastMessagePreview;
      })
      .toContain('ippopotamo');
    await server.kill();
    expect(await cutOff).toBeNull();
    await server.run();
    await expect
      .poll(async () => (await notices()).map(({ kind }) => kind), {
        timeout: 20_000,
        interval: 250,
      })
      .toContain('answer');
    const words = await ask('Allora?');
    expect(words).toContain('ippopotamo');
    expect(words).not.toContain('Allora');
  });

  it('loses nothing when it is killed while it works', async () => {
    const saved: string[] = [];
    let working = true;
    const work = (async () => {
      for (let turn = 1; working; turn += 1) {
        const text = `Nota ${turn}`;
        const done = await addNote(text).then(
          () => true,
          () => false,
        );
        if (!done) return;
        saved.push(text);
      }
    })();
    await expect.poll(() => saved.length).toBeGreaterThan(20);
    await server.kill();
    working = false;
    await work;
    await server.run();
    const all = await notes();
    expect(all).toEqual(expect.arrayContaining(saved));
  });

  it('goes back to a copy when it is asked, and keeps what was there', async () => {
    await addNote('Prima della copia');
    const { text } = await server.command('copy');
    expect(text).toContain('I dati sono al sicuro in');
    await addNote('Dopo la copia');
    const { text: told, code } = await server.command('restore', 'latest');
    expect(code, told).toBe(0);
    expect(await server.ended()).toBe(0);
    expect(told).toContain('Quelli di prima sono in');

    await server.run();
    await server.signIn();
    expect(await notes()).toContain('Prima della copia');
    expect(await notes()).not.toContain('Dopo la copia');
    expect(readdirSync(server.data).filter((name) => /^pglite-\d{4}/.test(name))).toHaveLength(1);
  });

  it('refuses a file that is not a copy, and goes on with its data', async () => {
    const wrong = join(server.home, 'altro.tar.gz');
    writeFileSync(wrong, 'Caro diario');
    const { code } = await server.command('restore', wrong);
    expect(code).toBe(1);
    await server.ended();
    const { text } = await server.command('restore', join(server.home, 'non-esiste'));
    expect(text).toContain("Questo file non c'è");
    await server.run();
    expect(await notes()).toContain('Prima della copia');
  });

  it('puts the last good copy in the place of damaged data, and says it', async () => {
    await server.command('copy');
    const good = copies().at(-1) ?? '';
    // The newest is damaged too: the one before takes its place.
    writeFileSync(
      join(server.data, 'backups', 'jarvis-2099-01-01-00.00.00.tar.gz'),
      randomBytes(5_000),
    );
    expect((await server.command('stop')).text).toContain('JARVIS si è fermato');
    expect(await server.ended()).toBe(0);
    writeFileSync(join(server.data, 'pglite/global/pg_control'), Buffer.alloc(8_192));

    await server.run();
    await server.signIn();
    expect(await notes()).toContain('Prima della copia');
    expect(server.log).toContain(good);
    await expect
      .poll(async () => (await notices()).map(({ title }) => title))
      .toContain('Ho recuperato i tuoi dati da una copia');
    rmSync(join(server.data, 'backups', 'jarvis-2099-01-01-00.00.00.tar.gz'));
  });

  it('puts a copy in the place of data that have disappeared', async () => {
    await server.command('stop');
    await server.ended();
    renameSync(join(server.data, 'pglite'), join(server.home, 'nascosto'));
    await server.run();
    await server.signIn();
    expect(await notes()).toContain('Prima della copia');
  });

  it('gives an address to choose a new password, once', async () => {
    const { text } = await server.command('password', '--json');
    const { link } = JSON.parse(text) as { link: string };
    expect(link.startsWith(`${server.url}/reset-password#token=`)).toBe(true);
    const token = link.split('token=')[1] ?? '';
    const password = 'un altro segreto lungo';
    await server.api.call(API.resetPassword, { body: { token, password } });
    await server.signIn(password);
    await expect(
      server.api.call(API.resetPassword, { body: { token, password } }),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
    // Whoever has the address can enter: it is written nowhere.
    expect(server.log).not.toContain(token);
  });

  it('turns off the second factor of who has lost the phone, and says so', async () => {
    const password = 'un altro segreto lungo';
    const { secret } = await server.api.call(API.beginSecondFactor, { body: { password } });
    const code = codeOf(secret, stepAt(new Date()));
    await server.api.call(API.confirmSecondFactor, { body: { code } });
    await expect(server.signIn(password)).rejects.toMatchObject({
      code: 'second_factor_required',
    });
    expect((await server.command('second-factor-off')).text).toContain('basta la password');
    await server.signIn(password);
    const { items } = await server.api.call(API.listNotifications, { query: {} });
    expect(items.map(({ title }) => title)).toContain('Secondo fattore spento');
    expect(await server.command('second-factor-off')).toEqual({
      text: 'Il secondo fattore non è attivo\n',
      code: 1,
    });
    expect(server.log).not.toContain(secret);
  });

  it('speaks and understands by itself, once it has what it takes', async () => {
    const can = async () => {
      const { naturalVoice, ears } = await server.api.call(API.getCapabilities);
      return { naturalVoice, ears };
    };
    expect(await can()).toEqual({ naturalVoice: 'absent', ears: 'absent' });
    await server.command('stop');
    expect(await server.ended()).toBe(0);
    const put = (name: 'voice' | 'ears', id: string, model: Map<string, Uint8Array>) => {
      const folder = join(server.data, name, 'files');
      mkdirSync(folder, { recursive: true });
      for (const [file, data] of model) writeFileSync(join(folder, file), data);
      const files = [...model].map(([file, data]) => ({ name: file, size: data.length }));
      writeFileSync(join(folder, `${name}.json`), JSON.stringify({ id, files }));
    };
    // A voice that hums and ears that know four words, in the place of the true ones.
    put('voice', MODEL_ID, humFiles());
    put('ears', EAR_MODEL_ID, earFiles());
    await server.run();
    expect(await can()).toEqual({ naturalVoice: 'ready', ears: 'ready' });
    const { data, mimeType } = await server.api.download(API.speak, { body: { text: 'Ciao.' } });
    expect(mimeType).toBe('audio/wav');
    expect(secondsOf(data)).toBeCloseTo(humSeconds('Ciao.'), 1);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wavOf(['ciao', 'domani']))]), 'voce.wav');
    expect(await server.api.upload(API.transcribe, form)).toEqual({ text: 'ciao domani' });
  });

  it('writes what happens in its file, and nothing about the person', () => {
    expect(server.log).toContain('JARVIS is ready');
    expect(server.log).not.toContain('anna@example.com');
    expect(server.log).not.toContain('Prima della copia');
    // Nor what they say.
    expect(server.log).not.toContain('ciao domani');
  });

  it.skipIf(windows)('keeps its files for itself', () => {
    const mode = (path: string) => statSync(path).mode & 0o077;
    expect(mode(server.data)).toBe(0);
    expect(mode(server.logFile)).toBe(0);
    for (const copy of copies()) expect(mode(join(server.data, 'backups', copy))).toBe(0);
  });

  it('says that it is off, and does nothing, when it is off', async () => {
    await server.command('stop');
    await server.ended();
    for (const command of ['status', 'copy', 'code', 'password']) {
      expect(await server.command(command)).toEqual({
        text: 'JARVIS non è in funzione\n',
        code: 1,
      });
    }
    expect((await server.command('stop')).text).toContain('JARVIS era già fermo');
    expect((await server.command('cancella-tutto')).text).toContain('Questo comando non esiste');
    expect((await server.command('--help')).text).toContain('restore');
    expect(existsSync(join(server.data, 'jarvis-server.sock'))).toBe(false);
  });
});
