import { addressFor, AppError, isAppError, nextLine, sleep, truncate } from '@jarvis/shared';
import {
  RUN_STOP_EVENTS,
  type Locale,
  type RunEvent,
  type RunStatus,
  type SiriProblem,
} from '@jarvis/types';
import { say, sayTo } from '../core/language';
import type { Database } from '../database/client';
import { getSettings, type UserRow } from '../database/users';
import type { PushService } from '../notifications/push-service';
import type { RateLimiter } from '../security/rate-limiter';
import type { SiriCaller, SiriCommandRow, SiriCommands } from '../security/siri-commands';
import type { UsageService } from '../security/usage-service';
import type { ChatService } from './chat-service';
import type { RunRepository, RunRow } from './run-repository';

/** More than a person says in one breath. */
const LONGEST_QUESTION = 4_000;
/** Less than a minute of voice. */
const LONGEST_ANSWER = 600;
/** For so long a question goes on from the one before. */
const SAME_TALK_MINUTES = 10;
/** After this what was true may not be any more: the same question is asked again. */
const SAME_ANSWER_MS = 60_000;
const EACH_MINUTE = { limit: 10, windowSeconds: 60 };
const EACH_DAY = { limit: 100, windowSeconds: 86_400 };
/** To find out how long the Siri of a phone waits: it is written in `docs/TESTING.md`. */
const TRIAL_OF_PATIENCE = /^prova (\d{1,2}|\p{L}+) secondi$/u;
const LONGEST_TRIAL = 30;
/** A dictation writes the small numbers in words. */
const NUMBERS = [
  ...['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci'],
  ...['undici', 'dodici', 'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette'],
  ...['diciotto', 'diciannove', 'venti'],
];

export interface SiriAnswer {
  outcome: 'unfinished' | 'trial' | 'answered' | 'later' | 'approval' | 'refused' | 'failed';
  /** What Siri says. There is always something: silence would look like a fault. */
  words: string;
}

/** How long the phone is kept waiting. */
export interface SiriPatience {
  waitMs: number;
  /** For an answer that is being written already. */
  moreMs: number;
}

/** In the way in which JARVIS speaks to this person. `{name}` is what he calls them. */
type Speak = (tu: string, lei: string, en: string) => string;
type Asked = RunRow & { conversation_id: string; question: string };

const refused = (words: string): SiriAnswer => ({ outcome: 'refused', words });
const failed = (words: string): SiriAnswer => ({ outcome: 'failed', words });
const isActive = (status: RunStatus) => ['queued', 'running', 'awaiting_approval'].includes(status);

/** Without what a dictation writes differently each time. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** How one asks for an answer that has not been heard. */
const RESUMES: ReadonlySet<string> = new Set([
  ...['allora', 'e allora', 'dimmi', 'mi dica', 'dica', 'hai finito', 'ha finito', 'hai fatto'],
  ...['il resto', 'continua', 'e quindi', 'la risposta', 'che cosa hai trovato'],
  ...['cosa hai trovato', 'che cosa ha trovato', 'cosa ha trovato'],
  ...['well', 'so', 'go on', 'tell me', 'are you done', 'the rest', 'the answer'],
  ...['what did you find', 'what have you found'],
]);

/** Whether these words ask for an answer that nobody has heard yet. */
function isWanted(run: Asked, words: string, isLast: boolean): boolean {
  const isGoing = isActive(run.status);
  if (!isGoing && run.siri !== 'left') return false;
  if (words === plain(run.question)) {
    if (isGoing) return true;
    const age = Date.now() - (run.finished_at?.getTime() ?? 0);
    // What has only been read may have changed, but what has been done must not be done again.
    const hasActed = run.activities.some(
      ({ kind, status }) => status === 'completed' && kind !== 'read' && kind !== 'search',
    );
    if (run.status === 'completed' && (hasActed || age < SAME_ANSWER_MS)) return true;
  }
  // Where to confirm has been said already: after another question, «continua» is about that one.
  return RESUMES.has(words) && (isLast || run.status !== 'awaiting_approval');
}

/** As much of an answer as there is time for, by whole sentences. A voice runs over the end of a line. */
function sayable(answer: string): { words: string; isAll: boolean } {
  let words = '';
  let from = 0;
  const closed = () => (/[.!?…:;,]["'”’»)]*$/.test(words) ? words : `${words}.`);
  for (;;) {
    const line = nextLine(answer, from, true, LONGEST_ANSWER - words.length);
    if (!line) return { words, isAll: true };
    const isWhole =
      line.next === answer.length ||
      answer.charAt(line.next - 1) === '\n' ||
      /[.!?…]["'”’»)]*$/.test(line.text);
    if (!isWhole && words.length > LONGEST_ANSWER / 2) return { words: closed(), isAll: false };
    words = words ? `${closed()} ${line.text}` : line.text;
    if (!isWhole) return { words: `${words.replace(/[\s,;:–—]+$/, '')}…`, isAll: false };
    from = line.next;
  }
}

/** How many seconds a trial asks to wait. Null for any other question. */
function trialOf(question: string): number | null {
  const written = TRIAL_OF_PATIENCE.exec(plain(question))?.[1];
  if (!written) return null;
  const seconds = NUMBERS.includes(written) ? NUMBERS.indexOf(written) : Number(written);
  return seconds >= 1 && seconds <= LONGEST_TRIAL ? seconds : null;
}

/** Before knowing who is asking. */
export const notLinked = (locale: Locale, isBrowser: boolean): string =>
  isBrowser
    ? say(
        locale,
        'Questo indirizzo non si apre: va incollato nell’azione Ottieni contenuti dell’URL di un comando rapido. I passi sono in JARVIS.',
        'This address is not to be opened: it goes into the action Get Contents of URL of a shortcut. The steps are in JARVIS.',
      )
    : say(
        locale,
        'Questo comando non è più collegato a JARVIS. Nell’app, in Altro, apri la pagina di Siri e crea un indirizzo nuovo.',
        'This shortcut is no longer connected to JARVIS. In the app, in More, open the page of Siri and create a new address.',
      );

/**
 * Questions that a shortcut passes on for Siri. The phone waits a few seconds and says what it is given:
 * an answer that takes longer is announced, and told to whoever asks for it.
 */
export class SiriQuestions {
  /** For each person, who is choosing where a question goes: asked twice, it must be done once. */
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    private readonly options: {
      db: Database;
      commands: SiriCommands;
      chat: ChatService;
      runs: RunRepository;
      usage: UsageService;
      limiter: RateLimiter;
      push: PushService;
      patience: SiriPatience;
    },
  ) {}

  /** The shortcut is not finished yet: the voice says what to change, and the page of the app does too. */
  async unfinished({ user, command }: SiriCaller, problem: SiriProblem): Promise<SiriAnswer> {
    await this.options.commands.note(command, problem);
    const speak = await this.speakerFor(user);
    const words = {
      action: () => notLinked(user.locale, true),
      address: () =>
        speak(
          'Ci siamo quasi. In Ottieni contenuti dell’URL, accanto all’indirizzo, c’è altro: lascia solo l’indirizzo.',
          'Ci siamo quasi, {name}. In Ottieni contenuti dell’URL, accanto all’indirizzo, c’è altro: lasci solo l’indirizzo.',
          'Almost there, {name}. In Get Contents of URL, beside the address, there is something else: leave only the address.',
        ),
      method: () =>
        speak(
          'Ci siamo quasi. In Ottieni contenuti dell’URL tocca la freccetta, e in Metodo scegli POST.',
          'Ci siamo quasi, {name}. In Ottieni contenuti dell’URL tocchi la freccetta, e in Metodo scelga POST.',
          'Almost there, {name}. In Get Contents of URL tap the arrow, and choose POST as the Method.',
        ),
      words: () =>
        speak(
          'Ci siamo quasi: le tue parole non arrivano. In Corpo della richiesta scegli File, e in File metti Input fornito.',
          'Ci siamo quasi, {name}: le sue parole non arrivano. In Corpo della richiesta scelga File, e in File metta Input fornito.',
          'Almost there, {name}: your words do not arrive. As Request Body choose File, and as File choose Provided Input.',
        ),
    }[problem]();
    return { outcome: 'unfinished', words };
  }

  async ask(caller: SiriCaller, words: string, left: AbortSignal): Promise<SiriAnswer> {
    const { commands } = this.options;
    const { user, command } = caller;
    if (!words && !command.proved_at) return this.unfinished(caller, 'words');
    const speak = await this.speakerFor(user);
    if (!words) {
      return refused(
        speak(
          'Non ho sentito la domanda.',
          'Non ho sentito la domanda, {name}.',
          'I heard nothing, {name}.',
        ),
      );
    }
    // The first words are a trial: they are said back, and prove that everything is in its place.
    if (!command.proved_at && (await commands.prove(command))) {
      const said = truncate(words, 120).replace(/[.\s]+$/, '');
      return {
        outcome: 'trial',
        words: speak(
          `Ti sento. Hai detto: «${said}». Il comando è pronto: dalla prossima volta ti rispondo.`,
          `La sento, {name}. Ha detto: «${said}». Il comando è pronto: dalla prossima volta le rispondo.`,
          `I hear you, {name}. You said: “${said}”. The shortcut is ready: from next time I will answer you.`,
        ),
      };
    }
    await commands.use(command);
    if (user.locked_at) {
      return refused(
        speak(
          'Sono bloccato. Puoi sbloccarmi solo nell’app, con la password.',
          'Sono bloccato, {name}. Può sbloccarmi solo nell’app, con la password.',
          'I am locked, {name}. Only the app can unlock me, with your password.',
        ),
      );
    }
    if (words.length > LONGEST_QUESTION) {
      return refused(
        speak(
          'È troppo lunga per me: dimmela in breve.',
          'È troppo lunga per me, {name}: me la dica in breve.',
          'That is too long for me, {name}: please make it short.',
        ),
      );
    }
    const seconds = trialOf(words);
    if (seconds) {
      await sleep(seconds * 1_000, left).catch(() => undefined);
      return {
        outcome: 'trial',
        words: say(
          user.locale,
          `Ho aspettato ${seconds} secondi.`,
          `I have waited ${seconds} seconds.`,
        ),
      };
    }
    try {
      const chosen = await this.inTurn(user.id, () => this.runFor(caller, words, speak));
      return 'words' in chosen ? chosen : await this.wait(user, chosen, speak, left);
    } catch (error) {
      if (!isAppError(error)) throw error;
      return failed(this.describe(error, speak));
    }
  }

  /** What was asked with a key ends with it, also what was waiting for a confirmation. */
  async stopAll(userId: string): Promise<void> {
    const { db, chat } = this.options;
    const { rows } = await db.query<{ id: string }>(
      `select id from agent_runs where user_id = $1 and siri is not null
         and status in ('queued', 'running', 'awaiting_approval')`,
      [userId],
    );
    for (const { id } of rows) await chat.cancel(userId, id);
  }

  private inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(userId) ?? Promise.resolve()).then(work, work);
    const over = turn
      .catch(() => undefined)
      .then(() => {
        if (this.turns.get(userId) === over) this.turns.delete(userId);
      });
    this.turns.set(userId, over);
    return turn;
  }

  /** The answer to wait for: the one that nobody has heard, for whoever asks for it, or a new one. */
  private async runFor(
    { user, command: found }: SiriCaller,
    question: string,
    speak: Speak,
  ): Promise<RunRow | SiriAnswer> {
    const { chat, commands, limiter, runs, usage } = this.options;
    // Whoever was before may have begun a conversation, and the user may have changed the shortcut.
    const command = await commands.again(found);
    if (!command) return refused(notLinked(user.locale, false));
    const before = await this.asked(command);
    const isLast = (run: Asked) => run.conversation_id === command.conversation_id;
    const wanted = before.find((run) => isWanted(run, plain(question), isLast(run)));
    if (wanted) {
      await commands.follow(command, wanted.conversation_id);
      return runs.setWaiting(wanted.id);
    }
    const last = before.find(isLast);
    const isUnheard = last?.siri === 'left';

    // From here on it costs something.
    try {
      await limiter.consume('siri', user.id, EACH_MINUTE);
    } catch {
      return refused(
        speak(
          'Una alla volta: riprova tra un minuto.',
          'Una alla volta, {name}: riprovi tra un minuto.',
          'One at a time, {name}: please try again in a minute.',
        ),
      );
    }
    try {
      await limiter.consume('siri-day', user.id, EACH_DAY);
    } catch {
      return refused(
        speak(
          'Con Siri per oggi basta: puoi continuare nell’app.',
          'Con Siri per oggi basta, {name}: può continuare nell’app.',
          'That is all for today with Siri, {name}: you can go on in the app.',
        ),
      );
    }
    // Before the conversation begins, or it would remain empty.
    await usage.assertTokens(user);
    const asked = { content: question, spoken: true, siri: true } as const;
    // Another question must not take away what the one before is still doing, or waiting for.
    if (last && !(await runs.findActive(last.conversation_id))) {
      try {
        const { run } = await chat.send(user, last.conversation_id, {
          ...asked,
          heard: isUnheard ? 0 : null,
        });
        return run;
      } catch (error) {
        // Somebody has written there in the meantime, or has deleted it.
        if (!isAppError(error) || !['conflict', 'not_found'].includes(error.code)) throw error;
      }
    }
    const conversation = await chat.createConversation(user.id, {});
    await commands.follow(command, conversation.id);
    const { run } = await chat.send(user, conversation.id, asked);
    return run;
  }

  /**
   * What Siri has asked a short time ago, first of all in the conversation that goes on: of each one,
   * only if nothing has been done there since. After the user has gone on in the app there can be things
   * in it that Siri may not say.
   */
  private async asked({ user_id, conversation_id, asked_since }: SiriCommandRow): Promise<Asked[]> {
    const { rows } = await this.options.db.query<Asked>(
      `select r.*, asked.content as question
       from agent_runs r join conversations c on c.id = r.conversation_id
       cross join lateral (
         select content from messages where conversation_id = c.id and role = 'user'
         order by seq desc limit 1
       ) asked
       where r.user_id = $1 and r.siri is not null and r.created_at >= $2 and not c.archived
         and (c.id = $3 or r.siri = 'left' or r.status in ('queued', 'running'))
         and (r.status in ('queued', 'running')
           or c.last_message_at > now() - make_interval(mins => $4))
         and not exists (
           select 1 from agent_runs later
           where later.conversation_id = c.id and later.created_at > r.created_at)
         -- What is said in a call has no run.
         and not exists (
           select 1 from messages m left join agent_runs a on a.id = m.run_id
           where m.conversation_id = c.id and a.siri is null)
       order by c.id is not distinct from $3 desc, r.created_at desc`,
      [user_id, asked_since, conversation_id, SAME_TALK_MINUTES],
    );
    return rows;
  }

  private async wait(
    user: UserRow,
    run: RunRow,
    speak: Speak,
    left: AbortSignal,
  ): Promise<SiriAnswer> {
    const { runs } = this.options;
    let end = await this.endOf(user.id, run.id, left);
    if (!end) {
      const status = await runs.leave(run);
      if (status && status !== 'awaiting_approval') {
        return { outcome: 'later', words: await this.promise(user, run.id, speak) };
      }
      // It has ended, or needs a confirmation, at this very moment.
      end = await this.endedAs(user.id, run.id);
    }
    switch (end?.type) {
      case 'run.completed':
        return { outcome: 'answered', words: this.words(end.message?.content ?? '', speak) };
      case 'run.approval_required': {
        await runs.leave(run);
        const title = end.approvals[0]?.toolTitle ?? '';
        return {
          outcome: 'approval',
          words: speak(
            `Per «${title}» mi serve la tua conferma: la trovi in JARVIS, in Approvazioni.`,
            `Per «${title}» mi serve la sua conferma, {name}: la trova in JARVIS, in Approvazioni.`,
            `For “${title}” I need your confirmation, {name}: it is in JARVIS, in Approvals.`,
          ),
        };
      }
      case 'run.failed':
        return failed(this.describe(new AppError(end.error.code, end.error.message), speak));
      default:
        return failed(
          speak('Mi sono fermato.', 'Mi sono fermato, {name}.', 'I have stopped, {name}.'),
        );
    }
  }

  /** How it ends, if it does while the phone can wait. Null when it goes on. */
  private async endOf(userId: string, runId: string, left: AbortSignal): Promise<RunEvent | null> {
    const { chat, patience } = this.options;
    const over = new AbortController();
    let end: RunEvent | null = null;
    let isWriting = false;
    let isLate = false;
    const timers = [
      setTimeout(() => {
        isLate = true;
        if (!isWriting) over.abort();
      }, patience.waitMs),
      setTimeout(() => over.abort(), patience.waitMs + patience.moreMs),
    ];
    await chat
      .watch(
        userId,
        runId,
        (event) => {
          if (RUN_STOP_EVENTS.has(event.type)) end = event;
          if (event.type === 'run.delta') isWriting = true;
          // A tool takes as long as it takes.
          if (event.type === 'run.tool') {
            isWriting = false;
            if (isLate) over.abort();
          }
        },
        { live: true, signal: AbortSignal.any([left, over.signal]) },
      )
      .finally(() => timers.forEach(clearTimeout));
    return end;
  }

  private async endedAs(userId: string, runId: string): Promise<RunEvent | null> {
    let end: RunEvent | null = null;
    await this.options.chat.watch(
      userId,
      runId,
      (event) => {
        if (RUN_STOP_EVENTS.has(event.type)) end = event;
      },
      { live: false, signal: new AbortController().signal },
    );
    return end;
  }

  private words(answer: string, speak: Speak): string {
    const { words, isAll } = sayable(answer);
    if (!words) {
      return speak(
        'La risposta è da guardare: la trovi nell’app.',
        'La risposta è da guardare, {name}: la trova nell’app.',
        'The answer is something to look at, {name}: you will find it in the app.',
      );
    }
    if (isAll) return words;
    return `${words} ${speak(
      'Il resto lo trovi nell’app.',
      'Il resto lo trova nell’app.',
      'You will find the rest in the app.',
    )}`;
  }

  /** A notification is promised only to whom it will reach, and not to who has just confirmed in the app. */
  private async promise(user: UserRow, runId: string, speak: Speak): Promise<string> {
    const { push, runs } = this.options;
    const isAnnounced = (await runs.approvalsOf(runId)).length === 0;
    return isAnnounced && (await push.reaches(user, 'answer'))
      ? speak(
          'Ci sto ancora lavorando: ti mando una notifica appena ho finito.',
          'Ci sto ancora lavorando, {name}: le mando una notifica appena ho finito.',
          'I am still working on it, {name}: I will send you a notification as soon as I am done.',
        )
      : speak(
          'Ci sto ancora lavorando: richiamami tra poco e di’ «allora».',
          'Ci sto ancora lavorando, {name}: mi richiami tra poco e dica «allora».',
          'I am still working on it, {name}: call me again shortly and say “go on”.',
        );
  }

  /** The errors of the server are written for a screen, and to a friend: this is JARVIS who speaks. */
  private describe({ code }: AppError, speak: Speak): string {
    switch (code) {
      case 'consent_required':
        return speak(
          'Prima mi serve il tuo consenso: apri JARVIS.',
          'Prima mi serve il suo consenso, {name}: apra JARVIS.',
          'First I need your consent, {name}: open JARVIS.',
        );
      case 'quota_exceeded':
        return speak(
          'Per oggi ho raggiunto il limite di utilizzo: riprendo domani.',
          'Per oggi ho raggiunto il limite di utilizzo, {name}: riprendo domani.',
          'I have reached today’s limit, {name}: I will be back tomorrow.',
        );
      case 'ai_rate_limited':
        return speak(
          'Per ora ho raggiunto il mio limite. Riprova più tardi.',
          'Per ora ho raggiunto il mio limite, {name}. Riprovi più tardi.',
          'I have reached my limit for now, {name}. Try again later.',
        );
      case 'ai_not_configured':
        return speak(
          'L’accesso all’intelligenza artificiale manca o è scaduto: apri JARVIS.',
          'L’accesso all’intelligenza artificiale manca o è scaduto, {name}: apra JARVIS.',
          'The access to the AI is missing or has expired, {name}: open JARVIS.',
        );
      case 'ai_refused':
        return speak(
          'A questo non posso rispondere.',
          'A questo non posso rispondere, {name}.',
          'I cannot answer that, {name}.',
        );
      default:
        return speak(
          'Non ci sono riuscito. Riprova tra poco.',
          'Non ci sono riuscito, {name}. Riprovi tra poco.',
          'I could not do it, {name}. Try again shortly.',
        );
    }
  }

  private async speakerFor(user: UserRow): Promise<Speak> {
    const { personality } = await getSettings(this.options.db, user.id);
    const { locale } = user;
    const name = addressFor(personality.address, user.display_name, locale);
    return (tu, lei, en) =>
      sayTo({ locale, formal: personality.formal }, tu, lei, en).replace('{name}', () => name);
  }
}
