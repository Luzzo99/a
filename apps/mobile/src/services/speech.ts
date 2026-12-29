import {
  DEFAULT_NATURAL_VOICE,
  isNaturalVoice,
  LONGEST_LINE,
  nextLine,
  readingVoice,
  withTimeout,
  type Line,
} from '@jarvis/shared';
import { API, type ServerCapabilities, type VoiceName } from '@jarvis/types';
import { setAudioModeAsync } from 'expo-audio';
import * as SystemSpeech from 'expo-speech';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { t, voiceLanguage } from '@/i18n';
import { showError } from '@/stores/feedback';
import { currentCapabilities, useCapabilities } from './capabilities';
import { UserError } from './errors';
import { api, onSessionEnd } from './session';
import { currentSettings } from './settings';
import { hasVoice, isRefusal, playSound, prepareSound, whySilent } from './sound';
import { voiceOf } from './voice/device-voice';
import { beat, calm } from './voice/level';

export interface Speech {
  /** What is being read: the id of a message, or another name chosen by who asked for it. */
  messageId: string | null;
  /** What the voice is saying now, and how many of its characters it has said. */
  words: string;
  said: number;
  /** The browser has not let the voice start: it wants the user to press something. */
  refused: boolean;
}
const SILENCE: Speech = { messageId: null, words: '', said: 0, refused: false };
export const useSpeech = create<Speech>(() => SILENCE);

/** Whether there is a voice to answer with: one of the server, or the one of the device. */
const hasSome = (server: ServerCapabilities | undefined): boolean =>
  server?.speech || server?.naturalVoice === 'ready' || hasVoice();
export const canSpeak = (): boolean => hasSome(currentCapabilities());
export const useCanSpeak = (): boolean => hasSome(useCapabilities());

/** The voice of the server that reads aloud, or null when it is up to the one of the device. */
function whoReads(): VoiceName | null {
  const server = currentCapabilities();
  const { voice } = currentSettings().voice;
  // It may have been chosen elsewhere: a browser without a voice cannot be the one that speaks.
  const chosen = voice === 'device' && !hasVoice() ? DEFAULT_NATURAL_VOICE : voice;
  return server ? readingVoice(chosen, server) : null;
}

/**
 * To be called while the user presses something that JARVIS will answer aloud: browsers want it. Tells
 * whether something is being played for this, although nobody hears it.
 */
export const prepareVoice = (again = false, voice = whoReads()): boolean =>
  prepareSound({ recordings: voice !== null, again });

interface VoiceOptions {
  /** One of those of the server, or null for the one of the device. */
  voice: VoiceName | null;
  speed: number;
}

/**
 * - `answer`: it matters how much of it has been heard, and who waits for it is told when it cannot be.
 * - `remark`: something that JARVIS says besides the answers, such as a greeting.
 * - `notice`: a remark that nobody waits for. It is said by the voice that can, or not at all.
 */
type Kind = 'answer' | 'remark' | 'notice';
type ReaderOptions = VoiceOptions & { kind: Kind };

/** What a voice tells about something it was given to say. */
interface Progress {
  /** It has begun, or it has come to this character. A recording knows how long it lasts. */
  onReach: (character: number, durationMs?: number) => void;
  onEnd: (error?: unknown) => void;
}
interface Voice {
  /** What it is given while it speaks is said after the rest. */
  say: (text: string, progress: Progress) => void;
  stop: () => void;
  /** How many lines it is given: the one it is saying, and those that must be ready to follow it. */
  ahead: number;
  /** How many characters it can be given now, all together. */
  most: () => number;
}

/** A voice that never says a word, nor why, is not going to. */
const START_MS = 700;
/** Some say that they are speaking and are stuck: only being stopped makes them talk again. */
const STUCK_MS = 8_000;
/** After so long without an answer, a voice that works near the user is not going to give one. */
const PATIENCE_MS = 30_000;

/**
 * What the user has asked for is heard also when the iPhone is in silent mode, as a video would be. What
 * they have not is as silent as the rest of the phone.
 */
const audioModeOf = (kind: Kind) => ({
  playsInSilentMode: kind !== 'notice',
  allowsRecording: false,
});

function systemVoice(speed: number, kind: Kind): Voice {
  const language = voiceLanguage();
  const voice = voiceOf(language);
  let mode: Promise<void> | null = null;
  /** The lines it has not finished. */
  let left = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let hasBegun = false;
  let isOver = false;
  const speakOut = (text: string, options: SystemSpeech.SpeechOptions) => {
    // A browser has nothing to change, and wants to see that something is being pressed.
    if (Platform.OS === 'web') return SystemSpeech.speak(text, options);
    // Not before: until JARVIS speaks the user may be adding something, and this closes the microphone.
    // Nor once for ever: while an answer was being written, a notice may have been said.
    if (left === 0) mode = setAudioModeAsync(audioModeOf(kind)).catch(() => undefined);
    left += 1;
    void mode?.then(() => isOver || SystemSpeech.speak(text, options));
  };
  return {
    ahead: 2,
    // One line at a time: it can stop in the middle of what is longer.
    most: () => 0,
    say(text, { onReach, onEnd }) {
      clearTimeout(waiting);
      if (!hasBegun) {
        waiting = setTimeout(() => {
          const reason = whySilent();
          if (reason === 'refused') onEnd(new Error('NotAllowedError'));
          // There is nothing to press, nor to explain at every answer.
          else if (reason === 'mute') stopSpeaking();
          else waiting = setTimeout(stopSpeaking, STUCK_MS);
        }, START_MS);
      }
      const over = () => {
        clearTimeout(waiting);
        left -= 1;
        onEnd();
      };
      speakOut(text, {
        language,
        rate: speed,
        ...(voice ? { voice } : {}),
        onStart: () => {
          clearTimeout(waiting);
          hasBegun = true;
          onReach(0);
        },
        onBoundary: ({ charIndex }: { charIndex: number }) => onReach(charIndex),
        onDone: over,
        onError: over,
        // The system has given the loudspeaker to something else. It says so also of what was stopped here,
        // when another voice may have begun.
        onStopped: () => {
          if (!isOver) stopSpeaking();
        },
      });
    },
    stop() {
      isOver = true;
      clearTimeout(waiting);
      void SystemSpeech.stop();
    },
  };
}

/** How long a voice takes to say a character, more or less, for when it is not told. */
const CHARACTER_MS = 67;
/** How long a natural voice takes to prepare one here. At the beginning a slow device is imagined. */
let preparingMs = 35;

/** How long a recording lasts, when it can be told: those of the natural voice are never compressed. */
const lengthOf = ({ byteLength }: ArrayBuffer, mimeType: string) =>
  mimeType === 'audio/wav' ? (byteLength - 44) / 88.2 : undefined;
/**
 * A recording that takes so much longer than it lasts is not being heard. Nobody says it when earphones are
 * taken off, or when a phone in silent mode does not even begin.
 */
const LATE_MS = 5_000;

interface Piece {
  length: number;
  isHere: boolean;
  play: () => Promise<void>;
}

/**
 * How much a natural voice can be given while it says these pieces. What follows has to be ready
 * before they end, but the longer it is, the better it sounds.
 */
function atItsPace(pieces: readonly Piece[]): number {
  const freeMs = pieces.reduce(
    (sum, { length, isHere }) => sum + length * (CHARACTER_MS - (isHere ? 0 : preparingMs)),
    0,
  );
  return Math.min(LONGEST_LINE, Math.max(80, (0.8 * freeMs) / preparingMs));
}

/** A voice of the server. Every piece is asked for at once, and heard after the one before. */
function serverVoice(voice: VoiceName, kind: Kind): Voice {
  const natural = isNaturalVoice(voice);
  const connection = new AbortController();
  const { signal } = connection;
  const queue: Piece[] = [];
  let stopSound: (() => void) | null = null;
  let late: ReturnType<typeof setTimeout> | undefined;
  let arrivedAt = 0;
  const silence = () => {
    clearTimeout(late);
    stopSound?.();
    stopSound = null;
  };
  const advance = () => {
    silence();
    queue.shift();
    void queue[0]?.play();
  };
  return {
    // The one that works near the user prepares as much as it can while it is not in a hurry.
    ahead: natural ? 3 : 2,
    // The first words must come soon. The others sound better the more of them there are.
    most: () => (natural ? atItsPace(queue) : queue.length > 0 ? 600 : LONGEST_LINE),
    say(text, { onReach, onEnd }) {
      const { length } = text;
      const askedAt = Date.now();
      const ask = (until: AbortSignal) =>
        api.download(API.speak, { body: { text, voice } }, { signal: until });
      const sound = natural ? withTimeout(PATIENCE_MS, ask, signal) : ask(signal);
      const piece: Piece = {
        length,
        isHere: false,
        play: async () => {
          try {
            const { data, mimeType } = await sound;
            await setAudioModeAsync(audioModeOf(kind));
            if (signal.aborted) return;
            stopSound = playSound(data, mimeType, (error) => {
              if (signal.aborted) return;
              advance();
              onEnd(error && (isRefusal(error) ? error : new UserError(t('chat.notRead'))));
            });
            const lastsMs = lengthOf(data, mimeType);
            // The rest is not said either: it would be heard by who is around.
            late = setTimeout(stopSpeaking, (lastsMs ?? 4 * length * CHARACTER_MS) + LATE_MS);
            onReach(0, lastsMs);
          } catch (error) {
            if (signal.aborted) return;
            advance();
            onEnd(error);
          }
        },
      };
      sound.then(
        () => {
          piece.isHere = true;
          // They are prepared one at a time. The first one also waits for the voice to wake up.
          const took = (Date.now() - Math.max(askedAt, arrivedAt)) / length;
          preparingMs = Math.max(1, took < preparingMs ? took : preparingMs * 0.7 + took * 0.3);
          arrivedAt = Date.now();
        },
        // It may fail before its turn, when nobody is waiting for it yet.
        () => undefined,
      );
      queue.push(piece);
      if (queue.length === 1) void piece.play();
    },
    stop() {
      connection.abort();
      silence();
    },
  };
}

const GUESS_MS = 120;

let current: Reader | null = null;

/** Reads an answer aloud, also while it is still being written. */
export class Reader {
  /** What the voice was given and has not finished: the first is what it is saying. */
  private readonly lines: Line[] = [];
  private answer = '';
  private whole = false;
  /** Something that is not part of the answer, to be said after it. */
  private aside = '';
  /** Where in the answer the next line begins. */
  private next = 0;
  private heard = 0;
  private startedAt = 0;
  /** Characters in a millisecond, of what is being said. */
  private pace = 0;
  private tellsWhere = false;
  private stopped = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private id: string,
    private voice: Voice,
    private readonly speed: number,
    private readonly kind: Kind,
    /** Goes on in the place of a voice that cannot. */
    private spare: (() => Voice) | null = null,
  ) {}

  /**
   * The answer up to now, always from its beginning. `whole` when nothing follows for the moment: what
   * is there is said to the end.
   */
  write(answer: string, whole: boolean, id = this.id): void {
    // He goes on: what he had to add is not true any more.
    if (!whole || answer !== this.answer) this.aside = '';
    this.answer = answer;
    this.whole = whole;
    this.id = id;
    this.go();
  }

  /** Says something more after what there is of the answer, which may go on later. */
  add(text: string): void {
    this.whole = true;
    this.aside = text;
    this.go();
  }

  private go(): void {
    if (this.stopped) return;
    const { id } = this;
    if (current !== this) {
      if (!this.aside && !nextLine(this.answer, this.next, this.whole)) return;
      stopSpeaking();
      current = this;
      useSpeech.setState({ ...SILENCE, messageId: id });
      this.timer = setInterval(() => this.guess(), GUESS_MS);
    } else if (useSpeech.getState().messageId !== id) {
      useSpeech.setState({ messageId: id });
    }
    this.fill();
  }

  /** Tries again after a refusal, while the user is pressing something. */
  retry(): void {
    if (!useSpeech.getState().refused) return;
    useSpeech.setState({ refused: false });
    prepareVoice(true);
    this.lines.forEach((line) => this.say(line));
    this.fill();
  }

  /** Returns how much of the answer has been said, if it is one. */
  stop(): number | null {
    const [line] = this.lines;
    const { said } = useSpeech.getState();
    const heard = (said > 0 && line?.at[Math.min(said, line.at.length - 1)]) || this.heard;
    this.stopped = true;
    this.voice.stop();
    this.leave();
    return this.kind === 'answer' ? heard : null;
  }

  private leave(): void {
    clearInterval(this.timer);
    current = null;
    useSpeech.setState(SILENCE);
    calm();
  }

  private fill(): void {
    if (useSpeech.getState().refused) return;
    while (this.lines.length < this.voice.ahead) {
      const line = this.take() ?? this.takeAside();
      if (!line) break;
      this.next = line.next;
      this.lines.push(line);
      this.say(line);
    }
    if (this.lines.length > 0) return;
    if (this.whole) this.leave();
    else useSpeech.setState({ words: '', said: 0 });
  }

  /** What to say after the rest. */
  private take(): Line | null {
    const most = this.voice.most();
    let line = nextLine(
      this.answer,
      this.next,
      this.whole,
      Math.min(most || LONGEST_LINE, LONGEST_LINE),
    );
    while (line && this.lines.length > 0) {
      const more = nextLine(this.answer, line.next, this.whole);
      if (!more || line.text.length + more.text.length > most) break;
      line = {
        text: `${line.text}\n${more.text}`,
        at: [...line.at, line.next, ...more.at],
        next: more.next,
      };
    }
    return line;
  }

  private takeAside(): Line | null {
    const text = this.aside;
    if (!text || !this.whole) return null;
    this.aside = '';
    return { text, at: new Array<number>(text.length).fill(this.next), next: this.next };
  }

  private say(line: Line): void {
    // Browsers say that a voice has been stopped while it is being done: nothing must follow.
    const isMine = () => current === this && !this.stopped && this.lines.includes(line);
    this.voice.say(line.text, {
      onReach: (character, durationMs) => {
        if (isMine()) this.reach(line, character, durationMs);
      },
      onEnd: (error) => {
        if (isMine()) this.end(line, error);
      },
    });
  }

  private reach(line: Line, character: number, durationMs?: number): void {
    if (character > 0) {
      this.tellsWhere = true;
      this.show(character);
      return;
    }
    // Not every voice says when it has finished the one before.
    while (this.lines[0] !== line) this.heard = this.lines.shift()?.next ?? this.heard;
    this.startedAt = Date.now();
    this.pace = durationMs ? line.text.length / durationMs : this.speed / CHARACTER_MS;
    useSpeech.setState({ words: line.text, said: 0 });
  }

  private guess(): void {
    const { words, said } = useSpeech.getState();
    if (!words || this.tellsWhere) return;
    const reached = Math.floor((Date.now() - this.startedAt) * this.pace);
    // From one word to the next, as the voices that tell where they are.
    const start = words.lastIndexOf(' ', Math.min(reached, words.length)) + 1;
    if (start > said) this.show(start);
  }

  private show(said: number): void {
    useSpeech.setState({ said });
    beat();
  }

  private end(line: Line, error: unknown): void {
    const isNotice = this.kind === 'notice';
    if (error && isRefusal(error) && !isNotice) {
      useSpeech.setState({ words: '', said: 0, refused: true });
      return;
    }
    if (error && this.spare) {
      this.voice.stop();
      this.voice = this.spare();
      this.spare = null;
      this.lines.forEach((one) => this.say(one));
      return;
    }
    if (error) {
      stopSpeaking();
      if (!isNotice) showError(error);
      return;
    }
    this.lines.splice(0, this.lines.indexOf(line) + 1);
    this.heard = line.next;
    this.fill();
  }
}

/** A voice for an answer, with the settings of the user. */
export function createReader(
  id: string,
  {
    voice = whoReads(),
    speed = currentSettings().voice.speed,
    kind = 'answer',
  }: Partial<ReaderOptions> = {},
): Reader {
  const ofDevice = () => systemVoice(speed, kind);
  if (voice === null) return new Reader(id, ofDevice(), speed, kind);
  // A natural voice needs memory and time, which can be missing. An answer is better read by another. A
  // browser may also let only the voice of the device begin by itself.
  const spare = (isNaturalVoice(voice) || kind === 'notice') && hasVoice() ? ofDevice : null;
  return new Reader(id, serverVoice(voice, kind), speed, kind, spare);
}

/** Reads a whole text, instead of whatever is being read. To be called while the user presses. */
export function speak(
  messageId: string,
  markdown: string,
  options: Partial<ReaderOptions> = {},
): void {
  stopSpeaking();
  prepareVoice(false, options.voice);
  createReader(messageId, options).write(markdown, true);
}

/** Says something that nobody has asked for. Where no voice can begin by itself, it stays unsaid. */
export function speakUp(id: string, text: string): void {
  stopSpeaking();
  createReader(id, { kind: 'notice' }).write(text, true);
}

/** Silence. Returns how much of the answer had been said, or null when no answer was being read. */
export const stopSpeaking = (): number | null => current?.stop() ?? null;
onSessionEnd(stopSpeaking);

/**
 * To be called while the user asks something. What was being read gives way to the new answer and, where
 * the answers are read aloud, the voice gets ready for it.
 */
export function expectAnswer(): void {
  stopSpeaking();
  if (currentSettings().voice.speakReplies) prepareVoice();
}

/** For the button that a refused voice needs. */
export const speakAnyway = (): void => current?.retry();
