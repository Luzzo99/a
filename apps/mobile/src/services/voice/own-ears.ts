import { ConnectionError, isAppError, sleep, withTimeout } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { Attention } from '@jarvis/voice-engine/attention';
import { wav, type Recording } from '@jarvis/voice-engine/wav';
import { formWithData } from '../files';
import { call } from '../query';
import { api } from '../session';
import type { Deafness, Ears, EarsListener } from './ears';
import { calm, rise } from './level';
import { followMicrophone } from './microphone';

/** In seconds. What was said is understood better all together, but it must not become too long. */
const LONG = 12;
/** More than this is never asked at once: it is cut in the quietest of the last moments. */
const LONGEST = 24;
const LAST = 4;

/** While somebody speaks, what they have said until now is asked for no more often than this. */
const GLANCE_MS = 1_000;
/** A computer that needs more than this has to be left free for the end of the sentence. */
const QUICK_MS = 1_000;

/** The first time JARVIS has to wake up. */
const PATIENCE_MS = 20_000;
const RETRY_MS = 1_000;
/** A microphone that works is never silent for this long: even a room has its noise. */
const DEAF_MS = 3_000;
/** Some give nothing at all until somebody speaks. One that goes on like this is switched off. */
const MUTE_MS = 8_000;
let hasHeard = false;

/** How long the last recording took to be understood. */
let tookMs = Infinity;

async function wordsIn({ sound, rate }: Recording, signal: AbortSignal): Promise<string> {
  const form = formWithData(wav([sound], rate), 'voce.wav', 'audio/wav');
  const ask = async () => {
    const { text } = await withTimeout(
      PATIENCE_MS,
      (until) => api.upload(API.transcribe, form, {}, { signal: until }),
      signal,
    );
    return text.trim();
  };
  try {
    return await ask();
  } catch (error) {
    // The connection of a phone comes and goes. Who has stopped starts again when it is asked something,
    // and who is asked too much has to rest.
    const canPass =
      error instanceof ConnectionError ||
      (isAppError(error) && (error.code === 'internal_error' || error.code === 'rate_limited'));
    if (!canPass) throw error;
    await sleep(RETRY_MS, signal);
    return ask();
  }
}

/** All that was said or, if it is too much, up to where it is quietest: there a word ends and another begins. */
function beginningOf(said: Recording): Recording {
  const { sound, rate } = said;
  const longest = LONGEST * rate;
  if (sound.length <= longest) return said;
  const step = Math.round(rate / 20);
  let quietest = longest;
  let least = Infinity;
  for (let at = longest - LAST * rate; at + 2 * step <= longest; at += step) {
    const energy = sound.subarray(at, at + 2 * step).reduce((sum, value) => sum + value * value, 0);
    if (energy >= least) continue;
    least = energy;
    quietest = at + step;
  }
  return { sound: sound.subarray(0, quietest), rate };
}

/**
 * Listens with the microphone of this device, and has what it hears turned into words by JARVIS himself,
 * on the computer where he is. Only what sounds like a voice leaves from here.
 */
export function openOwnEars({ onOpen, onVoice, onWords, onClose }: EarsListener): Ears {
  const life = new AbortController();
  const microphone = new AbortController();
  let attention: Attention | null = null;
  let watch: ReturnType<typeof setInterval> | undefined;
  let openedAt = 0;
  let heardAt = 0;
  let quietSince = 0;
  /** What was understood once and for all, and is not listened to again. */
  let before = '';
  let words = '';
  /** What is being understood. If it is final it will not be listened to again, whatever is said next. */
  let asking: { wait: AbortController; isFinal: boolean } | null = null;
  let askedAt = 0;
  /** Somebody has just stopped speaking. */
  let isDue = false;
  /** They have, while something final was being understood: the rest is still to be asked for. */
  let isLate = false;
  let isFinishing = false;

  const closeMicrophone = () => {
    microphone.abort();
    clearInterval(watch);
    calm();
  };
  const close = () => {
    life.abort();
    asking?.wait.abort();
    closeMicrophone();
  };
  const giveUp = (why: Deafness | null) => {
    if (life.signal.aborted) return;
    close();
    onClose(why);
  };

  const understand = async (ears: Attention) => {
    const { said, isVoice } = ears;
    if (!said) return;
    // On a slow computer, starting again at every pause with more to hear would never come to an end.
    if (asking?.isFinal) {
      isLate = true;
      return;
    }
    asking?.wait.abort();
    const part = beginningOf(said);
    const isAll = part === said;
    const isFinal = !isAll || (!isVoice && ears.seconds > LONG);
    const wait = new AbortController();
    asking = { wait, isFinal };
    isLate = false;
    const sentAt = Date.now();
    askedAt = sentAt;
    try {
      const text = await wordsIn(part, wait.signal);
      if (wait.signal.aborted) return;
      asking = null;
      tookMs = Date.now() - sentAt;
      words = [before, text].filter(Boolean).join(' ');
      const isQuiet = !ears.isVoice;
      const isBehind = isLate || !isAll;
      // It was only a noise, or it has become too long to be heard again.
      if (isFinal || (isQuiet && !text)) {
        before = words;
        ears.forget(isQuiet && !isBehind ? Infinity : part.sound.length);
      }
      if (isBehind && (isQuiet || isFinishing) && ears.seconds > 0) {
        onWords(words, false, 0);
        // Who listens may have closed the ears, or used the words.
        if (!life.signal.aborted && !asking) void understand(ears);
        return;
      }
      const settled = isQuiet || isFinishing;
      isFinishing = false;
      if (isQuiet) onVoice?.(false);
      onWords(words, settled, isQuiet ? Date.now() - quietSince : 0);
    } catch (error) {
      if (wait.signal.aborted) return;
      const isAway =
        error instanceof ConnectionError || (isAppError(error) && error.code === 'timeout');
      giveUp(isAway ? 'unreachable' : 'stuck');
    }
  };

  const hear = (sound: Float32Array, rate: number) => {
    heardAt = Date.now();
    if (isFinishing) return;
    if (!hasHeard) {
      openedAt ||= heardAt;
      hasHeard = sound.some((value) => value !== 0);
      if (!hasHeard && heardAt - openedAt > MUTE_MS) return giveUp('stuck');
    }
    if (!attention) {
      attention = new Attention(rate, (isSpeaking) => {
        isDue = !isSpeaking;
        if (!isSpeaking) {
          quietSince = heardAt;
          return;
        }
        askedAt = heardAt;
        onVoice?.(true);
      });
      onOpen();
    }
    attention.hear(sound);
    if (life.signal.aborted) return;
    rise(attention.level);
    if (attention.isVoice) {
      const pause = Math.max(GLANCE_MS, 3 * tookMs);
      const isTime = tookMs < QUICK_MS && heardAt - askedAt >= pause;
      isDue = !asking && (isTime || attention.seconds > LONGEST);
    }
    if (!isDue) return;
    isDue = false;
    void understand(attention);
  };

  void call(API.wakeOwnModel, { params: { model: 'ears' } }).catch(() => undefined);
  // Who has finished does not need the microphone any more: the last words are still to come.
  const lose = (why: Deafness | null) => {
    if (!isFinishing) giveUp(why);
  };
  void followMicrophone({ onSound: hear, onEnd: () => lose(null) }, microphone.signal)
    .catch(() => 'stuck' as const)
    .then((why) => {
      if (microphone.signal.aborted) return;
      if (why) return giveUp(why);
      heardAt = Date.now();
      watch = setInterval(() => {
        // One that used to work has been taken away, for a call or because the computer slept.
        if (Date.now() - heardAt > DEAF_MS) lose(attention ? null : 'stuck');
      }, DEAF_MS / 3);
    });
  return {
    forget() {
      asking?.wait.abort();
      asking = null;
      isLate = false;
      isFinishing = false;
      before = '';
      words = '';
      attention?.forget();
    },
    finish(forGood = false) {
      const speaks = !!attention?.isVoice && attention.said !== null;
      if (!speaks && !asking) return false;
      isFinishing = true;
      if (forGood) closeMicrophone();
      else calm();
      if (attention && speaks) void understand(attention);
      return true;
    },
    close,
  };
}
