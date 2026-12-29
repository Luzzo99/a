import { AppError, type Logger } from '@jarvis/shared';
import type { Locale, OwnModel as Status } from '@jarvis/types';
import type { Say } from '@jarvis/voice-engine/engine';
import type { Remote } from '@jarvis/voice-engine/remote';
import type { Recording } from '@jarvis/voice-engine/wav';
import { say } from '../core/language';

/** Where a model is kept, and where it works: a computer and a page do it differently. */
export interface ModelHome<Asked, Answer> {
  /** Bytes to fetch. */
  readonly size: number;
  isReady(): Promise<boolean>;
  /** Fetches what is missing. `onReceived` is told how many bytes are here. */
  fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void>;
  remove(): Promise<void>;
  /** Wakes it up, in a thread of its own. */
  open(): Remote<Asked, Answer>;
}

interface Sentence {
  it: string;
  en: string;
}

/** Something that went wrong and that a person can understand. */
export class ModelProblem extends Error implements Sentence {
  readonly it: string;
  readonly en: string;

  constructor({ it, en }: Sentence, options?: ErrorOptions) {
    super(it, options);
    this.name = 'ModelProblem';
    this.it = it;
    this.en = en;
  }
}

/** What is said of a model that cannot work. */
interface Texts {
  absent: string;
  broken: string;
  unprepared: Sentence;
  stopped: Sentence;
}

const VOICE: Texts = {
  absent: 'La voce naturale va prima scaricata',
  broken: 'La voce naturale si è fermata',
  unprepared: {
    it: 'Non sono riuscito a preparare la voce naturale.',
    en: 'The natural voice could not be prepared.',
  },
  stopped: {
    it: "L'ultima volta la voce naturale si è fermata.",
    en: 'The last time the natural voice stopped.',
  },
};
const EARS: Texts = {
  absent: "L'ascolto privato va prima scaricato",
  broken: "L'ascolto privato si è fermato",
  unprepared: {
    it: "Non sono riuscito a preparare l'ascolto privato.",
    en: 'Private listening could not be prepared.',
  },
  stopped: {
    it: "L'ultima volta l'ascolto privato si è fermato.",
    en: 'The last time private listening stopped.',
  },
};

/** They take a lot of memory: when nobody has needed one for a while it goes away. */
const QUIET_MS = 5 * 60_000;
interface Options {
  logger: Logger;
  quietMs?: number;
}

/**
 * A model that JARVIS has in itself. It has to be fetched once, when somebody asks for it. Then it
 * works without any service, for free and without telling anybody what it is given.
 */
export class OwnModel<Asked, Answer> {
  private isReady = false;
  private received = 0;
  private problem: ModelProblem | null = null;
  private arriving: { connection: AbortController; end: Promise<void> } | null = null;
  private awake: Remote<Asked, Answer> | null = null;
  private quiet: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    private readonly home: ModelHome<Asked, Answer>,
    private readonly texts: Texts,
    private readonly logger: Logger,
    private readonly quietMs: number,
  ) {}

  private static async at<Asked, Answer>(
    home: ModelHome<Asked, Answer>,
    texts: Texts,
    { logger, quietMs = QUIET_MS }: Options,
  ): Promise<OwnModel<Asked, Answer>> {
    const model = new OwnModel(home, texts, logger, quietMs);
    try {
      model.isReady = await home.isReady();
    } catch (error) {
      model.problem = model.explained(error);
    }
    return model;
  }

  static voice(home: VoiceHome, options: Options): Promise<NaturalVoice> {
    return OwnModel.at(home, VOICE, options);
  }

  static ears(home: EarsHome, options: Options): Promise<OwnEars> {
    return OwnModel.at(home, EARS, options);
  }

  get state(): 'absent' | 'ready' {
    return this.isReady ? 'ready' : 'absent';
  }

  status(locale: Locale): Status {
    const { problem, home, arriving, received } = this;
    return {
      state: arriving ? 'arriving' : this.state,
      received: this.isReady ? home.size : Math.min(received, home.size),
      size: home.size,
      problem: problem && say(locale, problem.it, problem.en),
    };
  }

  /** Returns false when there is nothing to fetch. `onEnd` is called when it is here, or cannot be. */
  fetch(onEnd: () => void): boolean {
    if (this.isReady || this.arriving) return false;
    const connection = new AbortController();
    const { signal } = connection;
    this.received = 0;
    this.problem = null;
    const end = this.home
      .fetch((bytes) => (this.received = bytes), signal)
      .then(
        () => {
          this.isReady = !signal.aborted;
        },
        (error: unknown) => {
          if (!signal.aborted) this.problem = this.explained(error);
        },
      )
      .then(() => {
        this.arriving = null;
        if (!signal.aborted) onEnd();
      });
    this.arriving = { connection, end };
    return true;
  }

  private explained(error: unknown): ModelProblem {
    this.logger.warn({ err: error }, 'a model of JARVIS is not here');
    return error instanceof ModelProblem ? error : new ModelProblem(this.texts.unprepared);
  }

  async remove(): Promise<void> {
    this.isReady = false;
    await this.close();
    this.received = 0;
    this.problem = null;
    await this.home.remove();
  }

  /** To be called when there will be something to do soon: it takes a couple of seconds. */
  wake(): Remote<Asked, Answer> | null {
    if (!this.isReady) return null;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.sleep(), this.quietMs);
    this.awake ??= this.home.open();
    return this.awake;
  }

  private sleep(): void {
    clearTimeout(this.quiet);
    this.awake?.close();
    this.awake = null;
  }

  async ask(asked: Asked, signal: AbortSignal): Promise<Answer> {
    const { texts } = this;
    const model = this.wake();
    if (!model) throw new AppError('conflict', texts.absent);
    try {
      const answer = await model.ask(asked, signal);
      this.problem = null;
      return answer;
    } catch (error) {
      signal.throwIfAborted();
      // Somebody has just thrown it away.
      if (!this.isReady) throw new AppError('conflict', texts.absent);
      if (this.awake === model) {
        // The next time it starts again from the beginning.
        this.sleep();
        this.problem = new ModelProblem(texts.stopped);
      }
      throw new AppError('internal_error', texts.broken, { cause: error });
    }
  }

  async close(): Promise<void> {
    this.arriving?.connection.abort();
    await this.arriving?.end;
    this.sleep();
  }
}

export type VoiceHome = ModelHome<Say, Uint8Array>;
/** Reads aloud. */
export type NaturalVoice = OwnModel<Say, Uint8Array>;
export type EarsHome = ModelHome<Recording, string>;
/** Understand what is said. */
export type OwnEars = OwnModel<Recording, string>;
