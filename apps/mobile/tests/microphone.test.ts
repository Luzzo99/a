import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { setAudioModeAsync } from 'expo-audio';
import { followMicrophone } from '@/services/voice/microphone';
import type * as Browser from '@/services/voice/microphone';

const listener = { onSound: jest.fn(), onEnd: jest.fn() };
let life: AbortController;
beforeEach(() => {
  life = new AbortController();
});

/** The microphone of a phone. */
let mockAllowed = true;
let mockWorks = true;
let mockOpening: Promise<void> | undefined;
interface Stream {
  options: object;
  isOn: boolean;
  isFree: boolean;
  gives: (buffer: { data: ArrayBuffer; sampleRate: number }) => void;
}
const mockStreams: Stream[] = [];
jest.mock('expo', () => ({
  requireNativeModule: (name: string) => ({
    AudioStream: class {
      mine: (typeof mockStreams)[number];
      constructor(options: object) {
        expect(name).toBe('ExpoAudio');
        this.mine = { options, isOn: false, isFree: false, gives: () => undefined };
        mockStreams.push(this.mine);
      }
      addListener(event: string, gives: (typeof mockStreams)[number]['gives']) {
        expect(event).toBe('audioStreamBuffer');
        this.mine.gives = gives;
      }
      async start() {
        await mockOpening;
        if (!mockWorks) throw new Error('The microphone is in use');
        this.mine.isOn = true;
      }
      stop() {
        this.mine.isOn = false;
      }
      release() {
        this.mine.isFree = true;
      }
    },
  }),
}));
jest.mock('expo-audio', () => ({ setAudioModeAsync: jest.fn(async () => undefined) }));
const mockGetUserMedia = jest.fn();
jest.mock('@/services/voice/platform', () => ({
  allowMicrophone: async () => mockAllowed,
  openMicrophone: () => mockGetUserMedia(),
}));

describe('the microphone of a phone', () => {
  const stream = () => mockStreams.at(-1) as Stream;
  beforeEach(() => {
    mockStreams.length = 0;
    mockAllowed = true;
    mockWorks = true;
    mockOpening = undefined;
  });

  it('gives its sound until it is not needed any more', async () => {
    await expect(followMicrophone(listener, life.signal)).resolves.toBeNull();
    expect(stream()).toMatchObject({
      isOn: true,
      options: { sampleRate: 16_000, channels: 1, encoding: 'float32' },
    });
    stream().gives({ data: Float32Array.of(0.5, -0.25).buffer, sampleRate: 44_100 });
    expect(listener.onSound).toHaveBeenCalledWith(Float32Array.of(0.5, -0.25), 44_100);
    expect(setAudioModeAsync).not.toHaveBeenCalled();

    life.abort();
    expect(stream()).toMatchObject({ isOn: false, isFree: true });
    // JARVIS can be heard again.
    expect(setAudioModeAsync).toHaveBeenCalledWith({
      allowsRecording: false,
      playsInSilentMode: true,
    });
    stream().gives({ data: new ArrayBuffer(8), sampleRate: 44_100 });
    expect(listener.onSound).toHaveBeenCalledTimes(1);
  });

  it('says why it does not work', async () => {
    mockAllowed = false;
    await expect(followMicrophone(listener, life.signal)).resolves.toBe('refused');
    expect(mockStreams).toEqual([]);
    mockAllowed = true;
    mockWorks = false;
    await expect(followMicrophone(listener, life.signal)).resolves.toBe('stuck');
    expect(stream().isFree).toBe(true);
    // Who has changed their mind meanwhile is not recorded.
    mockWorks = true;
    const later = followMicrophone(listener, life.signal);
    life.abort();
    await expect(later).resolves.toBeNull();
    expect(mockStreams).toHaveLength(1);
  });

  it('is given back also when it opens after nobody needs it any more', async () => {
    let opens: () => void = () => undefined;
    mockOpening = new Promise((resolve) => {
      opens = resolve;
    });
    const later = followMicrophone(listener, life.signal);
    await new Promise(setImmediate);
    expect(stream()).toMatchObject({ isOn: false, isFree: false });
    life.abort();
    opens();
    await expect(later).resolves.toBeNull();
    expect(stream()).toMatchObject({ isOn: false, isFree: true });
  });
});

describe('the microphone of a browser', () => {
  const { navigator } = globalThis;
  const browser = globalThis as Record<string, unknown>;
  const contexts: FakeContext[] = [];
  let wantsItsRate = false;
  let hasWorklet = true;
  class FakeContext {
    sampleRate: number;
    isClosed = false;
    resume = jest.fn(async () => undefined);
    source = { context: this, connect: jest.fn() };
    audioWorklet = {
      addModule: jest.fn(async () => {
        if (!hasWorklet) throw new Error('Not found');
      }),
    };
    constructor({ sampleRate = 48_000 } = {}) {
      this.sampleRate = sampleRate;
      contexts.push(this);
    }
    createMediaStreamSource() {
      if (wantsItsRate && this.sampleRate !== 48_000) throw new Error('Another rate');
      return this.source;
    }
    async close() {
      this.isClosed = true;
    }
  }
  const nodes: { name: string; options: object; port: { onmessage?: (event: object) => void } }[] =
    [];
  const track: { stop: jest.Mock; onended: (() => void) | null } = {
    stop: jest.fn(),
    onended: null,
  };
  const context = () => contexts.at(-1) as FakeContext;
  const load = () => {
    let loaded: typeof Browser | undefined;
    jest.isolateModules(() => {
      loaded = jest.requireActual<typeof Browser>('@/services/voice/microphone.web');
    });
    return loaded as typeof Browser;
  };
  beforeEach(() => {
    contexts.length = 0;
    nodes.length = 0;
    wantsItsRate = false;
    hasWorklet = true;
    track.onended = null;
    mockGetUserMedia.mockResolvedValue({ getTracks: () => [track] });
    browser.isSecureContext = true;
    browser.AudioContext = FakeContext;
    browser.AudioWorkletNode = class {
      port = {};
      constructor(_context: FakeContext, name: string, options: object) {
        nodes.push({ name, options, port: this.port });
      }
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { mediaDevices: { getUserMedia: mockGetUserMedia } },
    });
  });
  afterEach(() => {
    delete browser.isSecureContext;
    delete browser.AudioContext;
    delete browser.AudioWorkletNode;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
  });

  it('is there only where the browser gives it, piece by piece', () => {
    expect(load().hasMicrophone).toBe(true);
    browser.isSecureContext = false;
    expect(load().hasMicrophone).toBe(false);
    browser.isSecureContext = true;
    delete browser.AudioWorkletNode;
    expect(load().hasMicrophone).toBe(false);
  });

  it('gives its sound until it is not needed any more', async () => {
    const microphone = load();
    await expect(microphone.followMicrophone(listener, life.signal)).resolves.toBeNull();
    expect(context().sampleRate).toBe(16_000);
    expect(context().audioWorklet.addModule).toHaveBeenCalledWith('/microphone.js');
    expect(context().source.connect).toHaveBeenCalledTimes(1);
    expect(context().resume).toHaveBeenCalled();
    expect(nodes).toMatchObject([{ name: 'microphone', options: { channelCount: 1 } }]);
    const [node] = nodes;
    node?.port.onmessage?.({ data: Float32Array.of(0.5) });
    expect(listener.onSound).toHaveBeenCalledWith(Float32Array.of(0.5), 16_000);
    // Something else has taken it.
    track.onended?.();
    expect(listener.onEnd).toHaveBeenCalledTimes(1);

    life.abort();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(context().isClosed).toBe(true);
    node?.port.onmessage?.({ data: Float32Array.of(0.5) });
    expect(listener.onSound).toHaveBeenCalledTimes(1);
  });

  it('keeps its own rate where the browser cannot change it', async () => {
    wantsItsRate = true;
    await expect(load().followMicrophone(listener, life.signal)).resolves.toBeNull();
    expect(contexts.map(({ sampleRate, isClosed }) => [sampleRate, isClosed])).toEqual([
      [16_000, true],
      [48_000, false],
    ]);
    nodes[0]?.port.onmessage?.({ data: Float32Array.of(0.5) });
    expect(listener.onSound).toHaveBeenCalledWith(Float32Array.of(0.5), 48_000);
  });

  it('says why it does not work', async () => {
    const { followMicrophone: follow } = load();
    for (const [name, why] of [
      ['NotAllowedError', 'refused'],
      ['NotFoundError', 'noMicrophone'],
      ['NotReadableError', 'stuck'],
    ]) {
      mockGetUserMedia.mockRejectedValueOnce(Object.assign(new Error('No'), { name }));
      await expect(follow(listener, life.signal)).resolves.toBe(why);
    }
    hasWorklet = false;
    await expect(follow(listener, life.signal)).resolves.toBe('stuck');
  });

  it('is given back at once by who has changed their mind meanwhile', async () => {
    const later = load().followMicrophone(listener, life.signal);
    life.abort();
    await expect(later).resolves.toBeNull();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(contexts).toEqual([]);
  });

  it('is followed in the thread of the sound, a fiftieth of a second at a time', () => {
    const messages: number[][] = [];
    let Microphone: (new () => { process: (inputs: Float32Array[][]) => boolean }) | undefined;
    const thread = createContext({
      sampleRate: 16_000,
      AudioWorkletProcessor: class {
        port = { postMessage: (piece: Float32Array) => messages.push([...piece]) };
      },
      registerProcessor: (name: string, processor: typeof Microphone) => {
        expect(name).toBe('microphone');
        Microphone = processor;
      },
    });
    runInContext(readFileSync('public/microphone.js', 'utf8'), thread);
    const follower = new (Microphone as NonNullable<typeof Microphone>)();
    const sound = Float32Array.from({ length: 1_000 }, (_, index) => index);
    // The browser gives 128 samples at a time, or nothing while it is not ready.
    expect(follower.process([[]])).toBe(true);
    for (let at = 0; at < sound.length; at += 128) {
      expect(follower.process([[sound.subarray(at, at + 128)]])).toBe(true);
    }
    expect(messages.map(({ length }) => length)).toEqual([320, 320, 320]);
    expect(messages.flat()).toEqual([...sound.subarray(0, 960)]);
  });
});
