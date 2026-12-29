import { AppError, ConnectionError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { recordingOf, type Word } from '@jarvis/voice-engine/testing';
import { readWav } from '@jarvis/voice-engine/wav';
import type { Deafness, Ears } from '@/services/voice/ears';
import type { SoundListener } from '@/services/voice/microphone';
import type * as OwnEars from '@/services/voice/own-ears';
import { openOwnEars } from '@/services/voice/own-ears';
import { api } from '@/services/session';
import { signIn } from './support';

/** What the microphone hears is decided by the tests, and so is what JARVIS understands. */
const mockMicrophones: { listener: SoundListener; signal: AbortSignal }[] = [];
let mockWhy: Deafness | null = null;
jest.mock('@/services/voice/microphone', () => ({
  followMicrophone: async (listener: SoundListener, signal: AbortSignal) => {
    mockMicrophones.push({ listener, signal });
    return mockWhy;
  },
}));
jest.mock('@/services/files', () => ({ formWithData: (data: Uint8Array) => ({ data }) }));

/** Almost a minute of sound goes through some of these tests: on a busy computer it takes its time. */
jest.setTimeout(30_000);

const RATE = 16_000;
/** A fiftieth of a second. */
const PIECE = RATE / 50;
/** A room where nobody speaks has its noise, that of the recordings too. */
const room = (seconds: number) => {
  let seed = 11;
  return Float32Array.from({ length: seconds * RATE }, () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return 0.0085 * ((seed / 2_147_483_647) * 2 - 1);
  });
};
const voice = (...words: Word[]) => recordingOf(words, { before: 0, after: 0 }).sound;
/** Somebody who talks for a while without stopping: every word takes half a second. */
const talk = (words: number) =>
  voice(...Array.from({ length: words }, (_, index) => (index % 2 ? 'ciao' : 'domani') as Word));

interface Asked {
  /** How much of what was said has been sent. */
  seconds: number;
  signal: AbortSignal | undefined;
  understands: (text: string) => Promise<void>;
  fails: (error: Error) => Promise<void>;
}
let asked: Asked[];
const lastAsked = () => asked.at(-1) as Asked;
/** How many seconds it takes to understand one: with more than none, it is done without being told. */
let slowness = 0;
/** What was understood in that way, to the end: the words are the numbers of the parts. */
let understood: number[];
let ears: Ears;
const listener = {
  onOpen: jest.fn(),
  onVoice: jest.fn(),
  onWords: jest.fn(),
  onClose: jest.fn(),
};
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const hears = async (...sounds: Float32Array[]) => {
  const { onSound } = (mockMicrophones.at(-1) as (typeof mockMicrophones)[number]).listener;
  for (const sound of sounds) {
    for (let at = 0; at < sound.length; at += PIECE) {
      onSound(sound.subarray(at, at + PIECE), RATE);
      await wait(20);
    }
  }
};

beforeEach(async () => {
  await signIn();
  server.reset();
  server.on(API.wakeOwnModel, () => undefined);
  mockMicrophones.length = 0;
  mockWhy = null;
  asked = [];
  understood = [];
  slowness = 0;
  jest.useFakeTimers();
  jest.spyOn(api, 'upload').mockImplementation((_endpoint, form, ...[, options]) => {
    const { sound, rate } = readWav((form as unknown as { data: Uint8Array }).data);
    return new Promise((resolve, reject) => {
      const signal = options?.signal;
      const seconds = sound.length / rate;
      signal?.addEventListener('abort', () => reject(new Error('given up')));
      if (slowness > 0) {
        setTimeout(
          () => {
            if (signal?.aborted) return;
            understood.push(seconds);
            resolve({ text: `${understood.length}` } as never);
          },
          seconds * slowness * 1_000,
        );
      }
      asked.push({
        seconds,
        signal,
        understands: async (text) => {
          resolve({ text } as never);
          await wait();
        },
        fails: async (error) => {
          reject(error);
          await wait();
        },
      });
    });
  });
  ears = openOwnEars(listener);
  await wait();
});
afterEach(() => {
  ears.close();
  jest.useRealTimers();
});

describe('the ears of JARVIS', () => {
  it('send what was said at every pause, and tell the words', async () => {
    expect(server.received(API.wakeOwnModel)).toMatchObject([{ params: { model: 'ears' } }]);
    expect(listener.onOpen).not.toHaveBeenCalled();
    await hears(room(1));
    expect(listener.onOpen).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);

    await hears(voice('ciao', 'jarvis'));
    expect(listener.onVoice.mock.calls).toEqual([[true]]);
    expect(asked).toEqual([]);
    await hears(room(0.3));
    expect(asked).toHaveLength(1);
    // Who was speaking may still be: only the words will tell.
    expect(listener.onVoice).toHaveBeenCalledTimes(1);
    await wait(400);
    await lastAsked().understands(' Ciao, Jarvis. ');
    expect(listener.onVoice).toHaveBeenLastCalledWith(false);
    expect(listener.onWords).toHaveBeenCalledTimes(1);
    const [words, settled, quietMs] = listener.onWords.mock.calls[0] as [string, boolean, number];
    expect([words, settled]).toEqual(['Ciao, Jarvis.', true]);
    expect(quietMs).toBeGreaterThanOrEqual(400);
    expect(quietMs).toBeLessThan(700);

    // It is understood better all together.
    const [first] = asked as [Asked];
    await hears(room(1), voice('domani'), room(0.5));
    expect(asked).toHaveLength(2);
    expect(lastAsked().seconds).toBeGreaterThan(first.seconds + 0.5);
    await lastAsked().understands('Ciao Jarvis, domani.');
    expect(listener.onWords).toHaveBeenLastCalledWith(
      'Ciao Jarvis, domani.',
      true,
      expect.any(Number),
    );

    // What was heard has been used.
    ears.forget();
    await hears(room(1), voice('stop'), room(0.5));
    expect(lastAsked().seconds).toBeLessThan(first.seconds);
    await lastAsked().understands('Stop.');
    expect(listener.onWords).toHaveBeenLastCalledWith('Stop.', true, expect.any(Number));
    expect(listener.onClose).not.toHaveBeenCalled();
  });

  it('tell something also while one speaks, if the computer is quick', async () => {
    await hears(room(1), voice('ciao'), room(0.5));
    await wait(200);
    await lastAsked().understands('Ciao.');
    listener.onWords.mockClear();
    await hears(talk(5));
    expect(asked).toHaveLength(2);
    await lastAsked().understands('Ciao domani');
    // They are still speaking.
    expect(listener.onWords).toHaveBeenLastCalledWith('Ciao domani', false, 0);
    expect(listener.onVoice).toHaveBeenLastCalledWith(true);
    // The next one is not over when they stop: the end of the sentence takes its place.
    await hears(talk(2));
    expect(asked).toHaveLength(3);
    const [, , glance] = asked as [Asked, Asked, Asked];
    await hears(room(0.4));
    expect(glance.signal?.aborted).toBe(true);
    expect(asked).toHaveLength(4);
    await wait(1_500);
    await lastAsked().understands('Ciao, domani ciao domani.');
    expect(listener.onWords).toHaveBeenCalledTimes(2);

    // This time it took too long: only the end of the sentence is asked for.
    await hears(talk(6), room(0.4));
    expect(asked).toHaveLength(5);
  });

  it('know how slow the computer is, also when one goes on speaking meanwhile', async () => {
    await hears(room(1), voice('ciao'), room(0.4));
    await wait(1_500);
    await hears(talk(2));
    await lastAsked().understands('Ciao.');
    expect(asked).toHaveLength(1);
    await hears(talk(14));
    expect(asked).toHaveLength(1);
    await hears(room(0.4));
    expect(asked).toHaveLength(2);
  });

  it('forget what was only a noise', async () => {
    await hears(room(3), voice('ciao'), room(0.4));
    await lastAsked().understands('');
    expect(listener.onVoice).toHaveBeenLastCalledWith(false);
    expect(listener.onWords).toHaveBeenLastCalledWith('', true, expect.any(Number));
    const { seconds } = lastAsked();
    await hears(room(1), voice('stop'), room(0.4));
    expect(lastAsked().seconds).toBeLessThanOrEqual(seconds + 0.1);
  });

  it('do not listen again to what is far, and cut where one breathes if one never stops', async () => {
    await hears(room(1), talk(26), room(0.4));
    expect(lastAsked().seconds).toBeGreaterThan(13);
    await wait(2_000);
    await lastAsked().understands('La prima parte.');
    await hears(room(1), voice('stop'), room(0.4));
    expect(lastAsked().seconds).toBeLessThan(2);
    await wait(100);
    await lastAsked().understands('La seconda.');
    expect(listener.onWords).toHaveBeenLastCalledWith(
      'La prima parte. La seconda.',
      true,
      expect.any(Number),
    );
    ears.forget();

    for (let half = 0; half < 56; half += 1) {
      const before = asked.length;
      await hears(talk(1));
      if (asked.length > before) await lastAsked().understands(`Fino a ${half / 2}.`);
    }
    expect(listener.onWords.mock.calls.slice(-1)).toEqual([
      [expect.stringMatching(/^Fino a [\d.]+\. Fino a [\d.]+\.$/), false, 0],
    ]);
    expect(Math.max(...asked.map(({ seconds }) => seconds))).toBeLessThanOrEqual(24);
    expect(lastAsked().seconds).toBeLessThan(8);
  });

  describe('where JARVIS is slow', () => {
    beforeEach(() => {
      slowness = 0.8;
    });

    /** What the last words are about, in seconds. */
    const told = () => {
      const [words, settled] = listener.onWords.mock.calls.at(-1) as [string, boolean];
      const parts = words.split(' ').map((part) => understood[Number(part) - 1] ?? 0);
      return { settled, parts, seconds: parts.reduce((sum, seconds) => sum + seconds, 0) };
    };

    it('do not begin again for ever, and lose nothing', async () => {
      await hears(room(1));
      // Short sentences, one after the other: each one would take the place of all those before.
      for (let sentence = 0; sentence < 14; sentence += 1) await hears(talk(5), room(0.4));
      expect(told().parts.length).toBeGreaterThan(1);
      expect(told().settled).toBe(false);
      // JARVIS is behind: until everything has been told, for who listens they are still speaking.
      expect(listener.onVoice).toHaveBeenLastCalledWith(true);
      await hears(room(30));
      expect(listener.onVoice).toHaveBeenLastCalledWith(false);
      // Fourteen sentences of two seconds and a half, and the pauses between them.
      expect(told().settled).toBe(true);
      expect(told().seconds).toBeGreaterThan(14 * 2.5);
      expect(told().seconds).toBeLessThan(14 * 3.2);
      expect(Math.max(...asked.map(({ seconds }) => seconds))).toBeLessThanOrEqual(24);
      expect(listener.onClose).not.toHaveBeenCalled();
    });

    it('are given one part at a time of who never stops, and then the rest', async () => {
      await hears(room(1), talk(60));
      // Nothing else would have been asked for while they were speaking.
      expect(asked).toHaveLength(1);
      expect(lastAsked().seconds).toBeGreaterThan(19);
      expect(ears.finish()).toBe(true);
      expect(ears.finish()).toBe(true);
      // What is heard from now on is not for JARVIS, and he does not need the microphone any more.
      await hears(talk(10));
      mockMicrophones.at(-1)?.listener.onEnd();
      await wait(40_000);
      expect(asked).toHaveLength(2);
      expect(listener.onWords.mock.calls).toEqual([
        ['1', false, 0],
        ['1 2', true, 0],
      ]);
      expect(told().seconds).toBeGreaterThan(29);
      expect(told().seconds).toBeLessThan(31);
      // Only afterwards they notice that they have none.
      expect(listener.onClose.mock.calls).toEqual([[null]]);
      const [closedAt = 0] = listener.onClose.mock.invocationCallOrder;
      expect(closedAt).toBeGreaterThan(Math.max(...listener.onWords.mock.invocationCallOrder));
    });

    it('stop where what was said has been used', async () => {
      await hears(room(1), talk(28), room(0.4), talk(4), room(0.4));
      expect(asked).toHaveLength(1);
      ears.forget();
      expect(lastAsked().signal?.aborted).toBe(true);
      await wait(20_000);
      expect(asked).toHaveLength(1);
      expect(listener.onWords).not.toHaveBeenCalled();
    });
  });

  it('tell at once the words of who has nothing to add', async () => {
    await hears(room(1));
    expect(ears.finish()).toBe(false);
    await hears(voice('ciao', 'domani'));
    expect(asked).toEqual([]);
    expect(ears.finish()).toBe(true);
    expect(asked).toHaveLength(1);
    await lastAsked().understands('Ciao, domani.');
    expect(listener.onWords).toHaveBeenLastCalledWith('Ciao, domani.', true, 0);
    ears.forget();

    // Also when they have just stopped, and it has already been asked for.
    await hears(room(1), voice('stop'), room(0.4));
    expect(asked).toHaveLength(2);
    expect(ears.finish()).toBe(true);
    expect(asked).toHaveLength(2);
    await lastAsked().understands('Stop.');
    expect(ears.finish()).toBe(false);
  });

  it('give the microphone back at once, if nobody will be listened to any more', async () => {
    const isOn = () => mockMicrophones.at(-1)?.signal.aborted === false;
    await hears(room(1), voice('ciao'));
    expect(ears.finish()).toBe(true);
    expect(isOn()).toBe(true);
    expect(ears.finish(true)).toBe(true);
    expect(isOn()).toBe(false);
    await wait(6_000);
    await lastAsked().understands('Ciao.');
    expect(listener.onWords.mock.calls).toEqual([['Ciao.', true, 0]]);
    await wait(6_000);
    expect(listener.onClose).not.toHaveBeenCalled();
  });

  it('say why they cannot work any more', async () => {
    const again = async () => {
      listener.onClose.mockClear();
      ears = openOwnEars(listener);
      await wait();
    };
    const says = async () => {
      await hears(room(1), voice('ciao'), room(0.4));
    };
    // One request may be lost on the way.
    await says();
    await lastAsked().fails(new ConnectionError(null));
    await wait(1_000);
    expect(asked).toHaveLength(2);
    await lastAsked().understands('Ciao.');
    expect(listener.onWords).toHaveBeenLastCalledWith('Ciao.', true, expect.any(Number));
    await says();
    await lastAsked().fails(new ConnectionError(null));
    await wait(1_000);
    expect(listener.onClose).not.toHaveBeenCalled();
    await lastAsked().fails(new ConnectionError(null));
    expect(listener.onClose.mock.calls).toEqual([['unreachable']]);
    expect(mockMicrophones.at(-1)?.signal.aborted).toBe(true);

    // Who has stopped may start again.
    await again();
    await says();
    const before = asked.length;
    await lastAsked().fails(new AppError('internal_error', 'Si è fermato'));
    expect(asked).toHaveLength(before);
    await wait(1_000);
    expect(asked).toHaveLength(before + 1);
    await lastAsked().understands('Ciao.');
    expect(listener.onWords).toHaveBeenLastCalledWith('Ciao.', true, expect.any(Number));
    await says();
    await lastAsked().fails(new AppError('internal_error', 'Si è fermato'));
    await wait(1_000);
    await lastAsked().fails(new AppError('internal_error', 'Si è fermato'));
    expect(listener.onClose.mock.calls).toEqual([['stuck']]);

    await again();
    await says();
    await wait(1_000);
    expect(listener.onClose).not.toHaveBeenCalled();
    await hears(room(20));
    expect(listener.onClose.mock.calls).toEqual([['unreachable']]);
  });

  it('close when the microphone is refused, taken away or silent', async () => {
    const again = async (why: Deafness | null = null) => {
      ears.close();
      listener.onClose.mockClear();
      mockWhy = why;
      ears = openOwnEars(listener);
      await wait();
    };
    await again('refused');
    expect(listener.onClose.mock.calls).toEqual([['refused']]);

    // It gives nothing: it does not work.
    await again();
    await wait(5_000);
    expect(listener.onClose.mock.calls).toEqual([['stuck']]);
    // It used to work: something else needs it, or the computer has slept.
    await again();
    await hears(room(1));
    await wait(2_000);
    expect(listener.onClose).not.toHaveBeenCalled();
    await wait(3_000);
    expect(listener.onClose.mock.calls).toEqual([[null]]);
    await again();
    await hears(room(1));
    mockMicrophones.at(-1)?.listener.onEnd();
    expect(listener.onClose.mock.calls).toEqual([[null]]);
  });

  it('say that a microphone is switched off only if it has never given a sound', async () => {
    let open = openOwnEars;
    jest.isolateModules(() => {
      open = jest.requireActual<typeof OwnEars>('@/services/voice/own-ears').openOwnEars;
    });
    const nothing = (seconds: number) => new Float32Array(seconds * RATE);
    ears.close();
    ears = open(listener);
    await wait();
    await hears(nothing(7));
    expect(listener.onClose).not.toHaveBeenCalled();
    await hears(nothing(2));
    expect(listener.onClose.mock.calls).toEqual([['stuck']]);

    // Some give nothing at all until somebody speaks.
    listener.onClose.mockClear();
    ears = open(listener);
    await wait();
    await hears(nothing(2), Float32Array.of(0.0001), nothing(30));
    ears.close();
    ears = open(listener);
    await wait();
    await hears(nothing(30));
    expect(listener.onClose).not.toHaveBeenCalled();
  });

  it('are deaf once they are closed', async () => {
    await hears(room(1), voice('ciao'), room(0.4));
    ears.close();
    expect(mockMicrophones.at(-1)?.signal.aborted).toBe(true);
    expect(lastAsked().signal?.aborted).toBe(true);
    await lastAsked().understands('Ciao.');
    await hears(voice('stop'), room(1));
    await wait(10_000);
    expect(asked).toHaveLength(1);
    expect(listener.onWords).not.toHaveBeenCalled();
    expect(listener.onClose).not.toHaveBeenCalled();
  });
});
