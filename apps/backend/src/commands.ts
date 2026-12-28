import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppError, isAppError, systemClock } from '@jarvis/shared';
import { knock } from '@jarvis/shared/door';
import type { Locale } from '@jarvis/types';
import type { Container } from './container';
import type { Config } from './core/config';
import { explain, longDay, say } from './core/language';
import { qrCode } from './core/qr';
import { dayOf, timeOf } from './core/time';
import { Copies, sizeOf, type DataCopy } from './database/copies';
import type { EmbeddedDatabase } from './database/embedded';
import { lockData, serverDoor, type Keeper } from './database/keeper';
import { UPKEEP_EVERY_MS } from './database/upkeep';
import type { UserRow } from './database/users';

const COPIES_EVERY_MS = 10 * 60_000;
/** A server that stops finishes what it is saving. */
const STOP_MS = 40_000;
const COPY_MS = 20 * 60_000;

export interface ServerStatus {
  version: string;
  address: string;
  ai: Config['ai']['provider'];
  /** The name of the person, once they have an account. */
  account: string | null;
  computers: number;
  data: { folder: string; bytes: number };
  copies: { folder: string; count: number; last: { path: string; at: string } | null };
}

// Inside the server ------------------------------------------------------------------------------

/** The account of who has installed this server: the first one, and usually the only one. */
async function ownerOf(db: EmbeddedDatabase): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>('select * from users order by created_at limit 1');
  return rows[0] ?? null;
}

function reasonOf(error: unknown, locale: Locale): string {
  if (isAppError(error)) return explain(error, locale);
  return say(
    locale,
    'Una parte dei dati non si legge o non si scrive: il disco potrebbe avere un problema',
    'A part of the data cannot be read or written: the disk may have a problem',
  );
}

/**
 * What a server with its own data does more than the others: it keeps them in order, makes the
 * copies, tells the person when something is wrong, and answers the commands of this computer.
 */
export function attend(
  keeper: Keeper,
  db: EmbeddedDatabase,
  container: Container,
  stop: () => void,
): void {
  const { config, auth, secondFactor, computers, notifications, scheduler, logger } = container;
  const { copies, restored } = keeper;

  const tell = async (
    dedupeKey: string,
    text: (locale: Locale, when: (copy: DataCopy) => string) => { title: string; body: string },
  ) => {
    const owner = await ownerOf(db);
    if (!owner) return;
    await notifications.notify(owner.id, {
      kind: 'security',
      dedupeKey,
      text: (locale) =>
        text(locale, ({ at }) =>
          [longDay(dayOf(at, owner.timezone), locale), timeOf(at, owner.timezone)].join(', '),
        ),
    });
  };

  const copyOfToday = async () => {
    // The first one is made soon after the account: before, there is nothing to lose.
    if (!(await ownerOf(db))) return;
    const error = await keeper.copyOfToday(db);
    if (!error) return;
    const [last] = await copies.list();
    await tell(`copy-failed:${dayOf(container.clock(), 'UTC')}`, (locale, when) => ({
      title: say(locale, 'La copia dei dati non è riuscita', 'The copy of your data failed'),
      body: [
        `${reasonOf(error, locale)}.`,
        last
          ? say(locale, `L'ultima buona: ${when(last)}.`, `The last good one: ${when(last)}.`)
          : say(locale, 'Non ce ne sono altre.', 'There are no others.'),
      ].join(' '),
    }));
  };

  scheduler.add(
    { name: 'upkeep', everyMs: UPKEEP_EVERY_MS, run: () => db.tidyUp() },
    { name: 'copies', everyMs: COPIES_EVERY_MS, run: copyOfToday },
  );

  if (restored) {
    tell(`restored:${restored.path}:${Date.now()}`, (locale, when) => ({
      title: say(locale, 'Ho recuperato i tuoi dati da una copia', 'Your data come from a copy'),
      body: say(
        locale,
        `Il database era danneggiato: sono tornato alla copia di ${when(restored)}. Ciò che è successo dopo non c'è più.`,
        `The database was damaged: I went back to the copy of ${when(restored)}. What happened later is lost.`,
      ),
    })).catch((error: unknown) => logger.error({ err: error }, 'the restore was not announced'));
  }

  const owner = async (): Promise<UserRow> => {
    const user = await ownerOf(db);
    if (user) return user;
    throw new AppError('conflict', "Non c'è ancora un account: apri JARVIS e crealo");
  };
  const commands: Record<string, () => unknown> = {
    async status(): Promise<ServerStatus> {
      const [user, made] = await Promise.all([ownerOf(db), copies.list()]);
      const [last] = made;
      return {
        version: config.version,
        address: config.publicUrl,
        ai: config.ai.provider,
        account: user?.display_name ?? null,
        computers: user ? (await computers.list(user.id)).length : 0,
        data: { folder: db.dir, bytes: await sizeOf(db.dir) },
        copies: {
          folder: copies.folder,
          count: made.length,
          last: last ? { path: last.path, at: last.at.toISOString() } : null,
        },
      };
    },
    stop,
    async copy() {
      try {
        const { path, bytes } = await copies.make(db);
        return { path, bytes };
      } catch (error) {
        logger.error({ err: error }, 'the copy of the data has not succeeded');
        throw new AppError('internal_error', reasonOf(error, 'it'));
      }
    },
    code: async () => computers.createCode((await owner()).id),
    password: async () => auth.createResetLink((await owner()).id),
    'second-factor-off': async () => secondFactor.turnOff((await owner()).id),
  };
  keeper.answer = (request) => {
    const command = Object.hasOwn(commands, request) ? commands[request] : null;
    if (!command) throw new AppError('validation_error', 'Questo comando non esiste');
    logger.info({ command: request }, 'local command');
    return command();
  };
}

// In the terminal --------------------------------------------------------------------------------

const HELP = `Comandi del server di JARVIS, su questo computer:

  status              come sta: indirizzo, account, dati e copie
  stop                si ferma, dopo aver salvato tutto
  copy                fa subito una copia dei dati
  restore <file>      torna ai dati di una copia; "latest" è l'ultima
  code                dà un codice per collegare un computer
  password            dà l'indirizzo per scegliere una nuova password
  second-factor-off   spegne il secondo fattore, per chi non ha più né il telefono né i codici
                      di recupero
  qr [indirizzo]      mostra il codice da inquadrare con il telefono per aprire JARVIS,
                      o l'indirizzo che scrivi

Con --json la risposta è fatta per un programma. Senza un comando, il server si avvia.
Con --settings=<file> le impostazioni sono quelle scritte in un file.
`;

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const moment = (at: string) =>
  new Date(at).toLocaleString('it-IT', { dateStyle: 'full', timeStyle: 'short' });

/** False when there was nothing to stop. */
async function stopServer(config: Config): Promise<boolean> {
  const door = serverDoor(config);
  if ((await knock(...door, 'stop')) === null) return false;
  for (const start = Date.now(); Date.now() - start < STOP_MS; await sleep(200)) {
    // An answer cut in half is the one of a server that is closing.
    if ((await knock(...door, '').catch(() => undefined)) === null) return true;
  }
  throw new AppError('timeout', 'JARVIS non si è fermato: riprova tra un minuto');
}

async function restore(config: Config, file: string): Promise<string> {
  const { database } = config;
  if (database.kind !== 'pglite') throw notHere();
  const copies = new Copies({
    database: database.dir,
    folder: database.copies,
    clock: systemClock,
  });
  const path = file === 'latest' ? (await copies.list())[0]?.path : resolve(file);
  if (!path) throw new AppError('not_found', `Non ci sono copie in ${database.copies}`);
  if (!existsSync(path)) throw new AppError('not_found', `Questo file non c'è: ${path}`);

  await stopServer(config);
  const door = await lockData(config, () => {
    throw new AppError('conflict', 'Sto tornando ai dati di una copia: riprova tra poco');
  });
  try {
    const { aside } = await copies.restore(path);
    return [
      `I dati sono quelli della copia ${path}`,
      ...(aside ? [`Quelli di prima sono in ${aside}`] : []),
      'Ora avvia JARVIS. Quando è un servizio di Windows riparte da solo entro un minuto.',
    ].join('\n');
  } finally {
    door?.close();
  }
}

const notHere = () =>
  new AppError(
    'conflict',
    'Questi comandi servono a un server con il database incorporato: questo usa PostgreSQL',
  );

/** What each command says to a person. */
const TOLD: Record<string, (answer: never) => string> = {
  status: ({ version, address, ai, account, computers, data, copies }: ServerStatus) =>
    [
      `JARVIS ${version} è in funzione: ${address}`,
      `Risponde: ${{ openai: 'OpenAI', claude: 'il tuo piano Claude', demo: 'la modalità demo' }[ai]}`,
      `Account: ${account ?? 'non ancora creato'}`,
      `Computer collegati: ${computers}`,
      `Dati: ${megabytes(data.bytes)} in ${data.folder}`,
      copies.last
        ? `Copie: ${copies.count} in ${copies.folder}, l'ultima di ${moment(copies.last.at)}`
        : `Copie: nessuna in ${copies.folder}`,
    ].join('\n'),
  copy: ({ path, bytes }: { path: string; bytes: number }) =>
    `I dati sono al sicuro in ${path} (${megabytes(bytes)})`,
  code: ({ code, expiresAt }: { code: string; expiresAt: string }) =>
    `Il codice per collegare un computer è ${code}\nVale fino a ${moment(expiresAt)}`,
  password: ({ link, expiresAt }: { link: string; expiresAt: string }) =>
    `Apri questo indirizzo e scegli la nuova password:\n${link}\nVale una volta sola, fino a ${moment(expiresAt)}`,
  'second-factor-off': () => 'Il secondo fattore è spento: per accedere ora basta la password',
};

/** What to write in the terminal. */
export async function runCommand(config: Config, words: readonly string[]): Promise<string> {
  const json = words.includes('--json');
  const [command = '', file] = words.filter((word) => word !== '--json');
  if (['help', '--help', '-h'].includes(command)) return HELP;
  if (command === 'qr') return qrCode(file ?? config.publicUrl, process.stdout.isTTY);
  if (command === 'restore' && file) return restore(config, file);
  if (config.database.kind !== 'pglite') throw notHere();
  if (command === 'stop') {
    return (await stopServer(config)) ? 'JARVIS si è fermato' : 'JARVIS era già fermo';
  }
  const told = Object.hasOwn(TOLD, command) ? TOLD[command] : null;
  if (!told) throw new AppError('validation_error', `Questo comando non esiste\n\n${HELP}`);
  const answer = await knock(...serverDoor(config), command, COPY_MS);
  if (answer === null) throw new AppError('conflict', 'JARVIS non è in funzione');
  return json ? JSON.stringify(answer) : told(answer as never);
}
