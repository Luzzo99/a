import { AppError, type Logger } from '@jarvis/shared';
import type { Locale, NaturalVoice as Status } from '@jarvis/types';
import type { Say } from '@jarvis/voice-engine/engine';
import type { RemoteVoice } from '@jarvis/voice-engine/remote';
import { say } from '../core/language';

/** Where the natural voice is kept, and where it speaks: a computer and a page do it differently. */
export interface VoiceHome {
  /** Bytes to fetch. */
  readonly size: number;
  isReady(): Promise<boolean>;
  /** Fetches what is missing. `onReceived` is told how many bytes are here. */
  fetch(onReceived: (bytes: number) => void, signal: AbortSignal): Promise<void>;
  remove(): Promise<void>;
  /** Wakes it up, in a thread of its own. */
  open(): RemoteVoice;
}

/** Something that went wrong and that a person can understand. */
export class VoiceProblem extends Error {
  constructor(
    readonly it: string,
    readonly en: string,
    options?: ErrorOptions,
  ) {
    super(it, options);
    this.name = 'VoiceProblem';
  }
}

/** It takes two hundred megabytes of memory: when nobody has needed it for a while it goes away. */
const QUIET_MS = 5 * 60_000;

/**
 * The voice that JARVIS has in himself. It has to be fetched once, when somebody asks for it. Then it
 * reads aloud without any service, for free and without telling anybody what it says.
 */
export class NaturalVoice {
  private isReady = false;
  private received = 0;
  private problem: VoiceProblem | null = null;
  private arriving: { connection: AbortController; end: Promise<void> } | null = null;
  private voice: RemoteVoice | null = null;
  private quiet: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    private readonly home: VoiceHome,
    private readonly logger: Logger,
    private readonly quietMs: number,
  ) {}

  static async at(
    home: VoiceHome,
    { logger, quietMs = QUIET_MS }: { logger: Logger; quietMs?: number },
  ): Promise<NaturalVoice> {
    const voice = new NaturalVoice(home, logger, quietMs);
    try {
      voice.isReady = await home.isReady();
    } catch (error) {
      voice.problem = voice.explained(error);
    }
    return voice;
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

  private explained(error: unknown): VoiceProblem {
    this.logger.warn({ err: error }, 'the natural voice is not here');
    if (error instanceof VoiceProblem) return error;
    return new VoiceProblem(
      'Non sono riuscito a preparare la voce naturale.',
      'The natural voice could not be prepared.',
    );
  }

  async remove(): Promise<void> {
    await this.close();
    this.isReady = false;
    this.received = 0;
    this.problem = null;
    await this.home.remove();
  }

  /** To be called when there will be something to say soon: it takes a couple of seconds. */
  wake(): RemoteVoice | null {
    if (!this.isReady) return null;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.sleep(), this.quietMs);
    this.voice ??= this.home.open();
    return this.voice;
  }

  private sleep(): void {
    clearTimeout(this.quiet);
    this.voice?.close();
    this.voice = null;
  }

  async say(input: Say, signal: AbortSignal): Promise<{ audio: Uint8Array; mimeType: string }> {
    const voice = this.wake();
    if (!voice) throw new AppError('conflict', 'La voce naturale va prima scaricata');
    try {
      const audio = await voice.say(input, signal);
      this.problem = null;
      return { audio, mimeType: 'audio/wav' };
    } catch (error) {
      signal.throwIfAborted();
      // The next time it starts again from the beginning.
      if (this.voice === voice) this.sleep();
      this.problem = new VoiceProblem(
        "L'ultima volta la voce naturale si è fermata.",
        'The last time the natural voice stopped.',
      );
      throw new AppError('internal_error', 'La voce naturale si è fermata', { cause: error });
    }
  }

  async close(): Promise<void> {
    this.arriving?.connection.abort();
    await this.arriving?.end;
    this.sleep();
  }
}
