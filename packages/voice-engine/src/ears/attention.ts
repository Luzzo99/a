import { running, withoutHighs, withoutLows } from '../filters.ts';
import type { Recording } from '../wav.ts';

/** The sound is judged so many times a second. */
const EACH_SECOND = 50;
/** Where a voice is: below there is the hum of a house, above its hiss. */
const LOWEST_HZ = 250;
const HIGHEST_HZ = 3_600;

/** How many decibels louder than the room somebody is when they begin to speak, and while they go on. */
const BEGINS_DB = 10;
const GOES_ON_DB = 6;
/** So many of the last moments have to be loud: a blow on the table is shorter than a word. */
const LOUD_MOMENTS = 4;
const LAST_MOMENTS = 6;
/** So many quiet ones in a row, and nobody is speaking any more. */
const QUIET_MOMENTS = 15;

/** The room is as loud as it was in the quietest moments of the last three seconds. */
const HALF_SECONDS = 6;
const TOGETHER = 5;
/** Quieter than this, a room is as good as this. */
const QUIET_ROOM_DB = -72;
/** What a microphone gives when it is only about to begin: nothing, and then less than there is. */
const NOTHING_DB = -95;
const WARM_MOMENTS = 5;
/** By now it has begun: if it still gives nothing, it is one that is silent between two words. */
const BEGUN_MOMENTS = 40;
/** A voice goes up and down: what is as loud as this for so long is not even a vowel that is held. */
const STEADY_DB = 5;
const STEADY_MOMENTS = 40;
/** At first a microphone gets better and better, and its hiss has to be known sooner. */
const FIRST_MOMENTS = 75;
const FIRST_STEADY_MOMENTS = 20;

/** What comes before the first loud moments is a part of the word too. */
const BEFORE_MOMENTS = 15;
/** Who opens the microphone may already be speaking, and it takes some time to know the room. */
const LEARNING_MOMENTS = 150;
/** Of the silence between two sentences so much is kept: it helps to understand them. */
const AFTER_MOMENTS = 30;
/** From here on a voice does not look louder. */
const LOUDEST_DB = 36;

const decibels = (energy: number): number => 10 * Math.log10(energy + 1e-12);

interface Moment {
  sound: Float32Array;
  loudness: number;
}

/** Follows what a microphone hears: tells when somebody is speaking, and keeps what they say. */
export class Attention {
  /** Somebody is speaking. */
  isVoice = false;
  /** How loud they are now, from 0 to 1. */
  level = 0;
  private readonly rate: number;
  private readonly onVoice: (isSpeaking: boolean) => void;
  private readonly filter: (value: number) => number;
  /** The moment that is coming, and how much of it has come. */
  private moment: Float32Array<ArrayBuffer>;
  private filled = 0;
  private energy = 0;

  private heard = 0;
  /** For how many moments the microphone has been giving something. */
  private warm = 0;
  private judged = 0;
  private energies: number[] = [];
  /** The quietest moments of the last half seconds. */
  private quietest: number[] = [];
  /** How loud the last moments were. */
  private lately: number[] = [];
  private loud: boolean[] = [];
  private quiet = 0;

  private kept: Float32Array[] = [];
  /** What was heard while nobody seemed to be speaking. */
  private before: Moment[] = [];

  constructor(rate: number, onVoice: (isSpeaking: boolean) => void) {
    const low = running(withoutLows(LOWEST_HZ, rate));
    const high = running(withoutHighs(HIGHEST_HZ, rate));
    this.rate = rate;
    this.filter = (value) => high(low(value));
    this.moment = new Float32Array(Math.round(rate / EACH_SECOND));
    this.onVoice = onVoice;
  }

  hear(sound: Float32Array): void {
    let rest = sound;
    while (rest.length > 0) {
      const part = rest.subarray(0, this.moment.length - this.filled);
      this.moment.set(part, this.filled);
      this.filled += part.length;
      this.energy += part.map(this.filter).reduce((sum, value) => sum + value * value, 0);
      if (this.filled === this.moment.length) this.judge();
      rest = rest.subarray(part.length);
    }
  }

  /** All that was said, without the long silences. Null when nobody has spoken. */
  get said(): Recording | null {
    const length = this.kept.reduce((sum, part) => sum + part.length, 0);
    if (!length) return null;
    const sound = new Float32Array(length);
    let at = 0;
    for (const part of this.kept) {
      sound.set(part, at);
      at += part.length;
    }
    return { sound, rate: this.rate };
  }

  /** How long that is. */
  get seconds(): number {
    return this.kept.length / EACH_SECOND;
  }

  /** Forgets the beginning of what was said, or all of it: then who goes on speaking begins again. */
  forget(samples = Infinity): void {
    let left = samples;
    while (this.kept[0] && left >= this.kept[0].length) {
      left -= this.kept[0].length;
      this.kept.shift();
    }
    if (samples < Infinity) return;
    this.isVoice = false;
    this.loud = [];
  }

  /** How loud the room is while nobody speaks. */
  private room(): number {
    return Math.max(QUIET_ROOM_DB, Math.min(...this.quietest));
  }

  private learn(energy: number): void {
    this.energies = [...this.energies.slice(1 - TOGETHER), energy];
    const sum = this.energies.reduce((total, value) => total + value, 0);
    if (this.judged % (EACH_SECOND / 2) === 0) {
      this.quietest = [...this.quietest.slice(1 - HALF_SECONDS), Infinity];
    }
    this.judged += 1;
    const last = this.quietest.pop() ?? Infinity;
    this.quietest.push(Math.min(last, decibels(sum / this.energies.length)));
  }

  /** The room may have become louder: somebody has turned on a fan, or the microphone hears better. */
  private notice(loudness: number): void {
    const enough = this.heard > FIRST_MOMENTS ? STEADY_MOMENTS : FIRST_STEADY_MOMENTS;
    this.lately = [...this.lately, loudness].slice(-enough);
    const highest = Math.max(...this.lately);
    const isSteady = highest - Math.min(...this.lately) < STEADY_DB;
    if (this.lately.length < enough || !isSteady) return;
    if (highest < this.room() + GOES_ON_DB) return;
    this.quietest = [this.lately.reduce((sum, value) => sum + value, 0) / enough];
  }

  private judge(): void {
    const energy = this.energy / this.moment.length;
    const moment = { sound: this.moment, loudness: decibels(energy) };
    this.moment = new Float32Array(this.moment.length);
    this.filled = 0;
    this.energy = 0;
    this.heard += 1;
    this.warm = moment.loudness > NOTHING_DB ? this.warm + 1 : 0;
    if (this.warm > WARM_MOMENTS || this.heard > BEGUN_MOMENTS) this.learn(energy);
    this.notice(moment.loudness);

    const above = moment.loudness - this.room();
    this.loud = [...this.loud.slice(1 - LAST_MOMENTS), above > BEGINS_DB];
    this.quiet = above > GOES_ON_DB ? 0 : this.quiet + 1;
    // Once some silence has been left out, a word begins there: it must not go before what comes first.
    const isAfter = this.kept.length > 0 && this.before.length === 0 && this.quiet <= AFTER_MOMENTS;
    if (this.isVoice || isAfter) {
      this.kept.push(moment.sound);
    } else {
      this.before.push(moment);
      const isLearning = this.judged < LEARNING_MOMENTS;
      const most = isLearning ? LEARNING_MOMENTS : BEFORE_MOMENTS + LAST_MOMENTS;
      this.before = this.before.slice(-most);
    }

    const isBeginning = this.loud.filter(Boolean).length >= LOUD_MOMENTS;
    if (!this.isVoice && (isBeginning || this.hadBegun())) {
      this.keepBefore();
      this.tell(true);
    } else if (this.isVoice && this.quiet >= QUIET_MOMENTS) {
      this.loud = [];
      this.tell(false);
    }
    this.level = this.isVoice ? Math.min(1, Math.max(0, above / LOUDEST_DB)) : 0;
  }

  /**
   * Who speaks as soon as the microphone opens is taken for the room, until they are silent: only then it
   * is known how quiet the room is, and a short word is already over.
   */
  private hadBegun(): boolean {
    if (this.heard > LEARNING_MOMENTS) return false;
    const loudest = this.room() + BEGINS_DB;
    return this.before.some((_, from) => {
      const loud = this.before
        .slice(from, from + LAST_MOMENTS)
        .map(({ loudness }) => loudness)
        .filter((loudness) => loudness > loudest);
      // The hiss of a microphone that gets better and better was louder too, but it only goes down.
      const rises = loud.some((high, index) =>
        loud.slice(0, index).some((low) => high - low > STEADY_DB),
      );
      return loud.length >= LOUD_MOMENTS && rises;
    });
  }

  /** The beginning of what is being said, now that it is known that somebody is saying it. */
  private keepBefore(): void {
    const room = this.room();
    const first = this.before.findIndex(({ loudness }) => loudness > room + GOES_ON_DB);
    const last = this.before.findLastIndex(({ loudness }) => loudness > room + GOES_ON_DB);
    this.quiet = this.before.length - 1 - last;
    for (const { sound } of this.before.slice(Math.max(0, first - BEFORE_MOMENTS))) {
      this.kept.push(sound);
    }
    this.before = [];
  }

  private tell(isSpeaking: boolean): void {
    this.isVoice = isSpeaking;
    this.onVoice(isSpeaking);
  }
}
