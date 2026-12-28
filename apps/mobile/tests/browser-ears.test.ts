import type * as BrowserEars from '@/services/voice/browser-ears';

/** The recognition of a browser, that does what the test says. */
class FakeRecognition {
  static all: FakeRecognition[] = [];
  static refusal: Error | null = null;
  lang = '';
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = jest.fn(() => {
    if (FakeRecognition.refusal) throw FakeRecognition.refusal;
    FakeRecognition.all.push(this);
  });
  abort = jest.fn();
  /** Everything it has heard: every entry is a result, final when it ends with a full stop. */
  hears(...results: string[]) {
    this.onresult?.({
      results: results.map((text) =>
        Object.assign([{ transcript: text.replace(/\.$/, ''), confidence: 0.9 }], {
          isFinal: text.endsWith('.'),
        }),
      ),
    });
  }
  fails(error: string) {
    this.onerror?.({ error });
  }
}
const { all } = FakeRecognition;
const last = () => all.at(-1) as FakeRecognition;

const listener = { onOpen: jest.fn(), onWords: jest.fn(), onClose: jest.fn() };
let ears: typeof BrowserEars;
const wait = (ms: number) => jest.advanceTimersByTime(ms);

const browser = globalThis as Record<string, unknown>;
const { navigator } = globalThis;
/** What the page around the app says to it. */
let host: EventTarget;
const load = (
  userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari/604.1',
) => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
  jest.isolateModules(() => {
    ears = jest.requireActual<typeof BrowserEars>('@/services/voice/browser-ears.web');
  });
};
beforeEach(() => {
  jest.useFakeTimers();
  all.length = 0;
  FakeRecognition.refusal = null;
  browser.isSecureContext = true;
  browser.webkitSpeechRecognition = FakeRecognition;
  host = new EventTarget();
  browser.addEventListener = host.addEventListener.bind(host);
  browser.removeEventListener = host.removeEventListener.bind(host);
  load();
});
afterEach(() => {
  delete browser.addEventListener;
  delete browser.removeEventListener;
  delete browser.webkitSpeechRecognition;
  delete browser.isSecureContext;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
  jest.useRealTimers();
});

describe('the ears of a browser', () => {
  it('are there only where the browser has them and lets them be used', () => {
    expect(ears.browserCanHear).toBe(true);
    browser.isSecureContext = false;
    load();
    expect(ears.browserCanHear).toBe(false);
    browser.isSecureContext = true;
    delete browser.webkitSpeechRecognition;
    load();
    expect(ears.browserCanHear).toBe(false);
  });

  it('tell the words while they are said, all together', () => {
    ears.openBrowserEars('it-IT', listener);
    expect(last()).toMatchObject({ lang: 'it-IT', continuous: true, interimResults: true });
    expect(listener.onOpen).not.toHaveBeenCalled();
    last().onstart?.();
    expect(listener.onOpen).toHaveBeenCalledTimes(1);
    last().hears('');
    expect(listener.onWords).not.toHaveBeenCalled();
    last().hears('che');
    last().hears('che tempo');
    last().hears('Che tempo fa.');
    last().hears('Che tempo fa.', ' domani');
    last().hears('Che tempo fa.', ' domani a Torino.');
    expect(listener.onWords.mock.calls).toEqual([
      ['che', false],
      ['che tempo', false],
      ['Che tempo fa', true],
      ['Che tempo fa domani', false],
      ['Che tempo fa domani a Torino', true],
    ]);
  });

  it('do not say twice what Android repeats, nor lose what an iPhone begins again', () => {
    ears.openBrowserEars('it-IT', listener);
    last().hears('no.', 'no aspetta.', 'no aspetta un momento.');
    expect(listener.onWords).toHaveBeenLastCalledWith('no aspetta un momento', true);
    // Only alike: they are two words.
    last().hears('no.', 'non lo so');
    expect(listener.onWords).toHaveBeenLastCalledWith('no non lo so', false);

    ears.openBrowserEars('it-IT', listener);
    last().hears('ricordami domani mattina alle');
    last().hears('nove');
    expect(listener.onWords).toHaveBeenLastCalledWith('ricordami domani mattina alle nove', false);
    last().hears('nove di chiamare il medico.');
    expect(listener.onWords).toHaveBeenLastCalledWith(
      'ricordami domani mattina alle nove di chiamare il medico',
      true,
    );
    // Corrected, and not begun again.
    ears.openBrowserEars('it-IT', listener);
    last().hears('e il');
    last().hears('ehi');
    expect(listener.onWords).toHaveBeenLastCalledWith('ehi', false);
  });

  it('stay open when the browser closes them, and remember what they were hearing', () => {
    ears.openBrowserEars('it-IT', listener);
    last().hears('ricordami');
    wait(5_000);
    last().onend?.();
    expect(listener.onWords).toHaveBeenLastCalledWith('ricordami', true);
    wait(0);
    expect(all).toHaveLength(2);
    last().hears('il pane.');
    expect(listener.onWords).toHaveBeenLastCalledWith('ricordami il pane', true);
    // Nobody has said anything for a while: some browsers call it an error.
    last().onend?.();
    wait(0);
    wait(8_000);
    last().fails('no-speech');
    last().onend?.();
    wait(0);
    expect(all).toHaveLength(4);
    // Safari may not say that it has ended.
    wait(8_000);
    last().fails('aborted');
    wait(1_100);
    expect(all).toHaveLength(5);
    expect(listener.onClose).not.toHaveBeenCalled();
  });

  it('begin from nothing after having been told to forget', () => {
    const open = ears.openBrowserEars('it-IT', listener);
    open.forget();
    expect(all).toHaveLength(1);
    last().hears('che ore sono');
    const first = last();
    open.forget();
    expect(first.abort).toHaveBeenCalled();
    expect(all).toHaveLength(2);
    first.hears('che ore sono a Roma');
    first.onend?.();
    wait(5_000);
    expect(all).toHaveLength(2);
    expect(listener.onWords).toHaveBeenCalledTimes(1);
    last().hears('grazie');
    expect(listener.onWords).toHaveBeenLastCalledWith('grazie', false);

    open.close();
    expect(last().abort).toHaveBeenCalled();
    last().hears('grazie mille');
    last().onend?.();
    wait(5_000);
    expect(all).toHaveLength(2);
    expect(listener.onWords).toHaveBeenCalledTimes(2);
    expect(listener.onClose).not.toHaveBeenCalled();
  });

  it('are closed when another window takes the place of this one', () => {
    const open = ears.openBrowserEars('it-IT', listener);
    last().hears('che ore sono');
    open.forget();
    host.dispatchEvent(new Event('jarvis:quiet'));
    expect(last().abort).toHaveBeenCalled();
    expect(listener.onClose.mock.calls).toEqual([[null]]);
    // Once closed, nothing else concerns them.
    host.dispatchEvent(new Event('jarvis:quiet'));
    wait(5_000);
    expect(all).toHaveLength(2);
    expect(listener.onClose).toHaveBeenCalledTimes(1);
  });

  it('say why they cannot be opened', () => {
    for (const [error, why] of [
      ['not-allowed', 'refused'],
      ['service-not-allowed', 'off'],
      ['audio-capture', 'noMicrophone'],
      ['network', 'offline'],
    ]) {
      listener.onClose.mockClear();
      ears.openBrowserEars('it-IT', listener);
      last().fails(error as string);
      // The end may follow or not.
      last().onend?.();
      wait(5_000);
      expect(listener.onClose.mock.calls).toEqual([[why]]);
    }
    expect(all).toHaveLength(4);

    listener.onClose.mockClear();
    FakeRecognition.refusal = new Error('InvalidStateError');
    ears.openBrowserEars('it-IT', listener);
    expect(listener.onClose).not.toHaveBeenCalled();
    wait(0);
    expect(listener.onClose.mock.calls).toEqual([['broken']]);
  });

  it('give up when they are closed as soon as they are opened', () => {
    ears.openBrowserEars('it-IT', listener);
    for (let turn = 1; turn <= 4; turn += 1) {
      expect(listener.onClose).not.toHaveBeenCalled();
      last().onend?.();
      wait(1_000);
    }
    expect(all).toHaveLength(4);
    expect(listener.onClose.mock.calls).toEqual([['broken']]);
  });

  it('do not ring again and again on Android, when nobody speaks', () => {
    load('Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/143.0.0.0 Mobile Safari/537.36');
    ears.openBrowserEars('it-IT', listener);
    last().hears('ciao.');
    last().onend?.();
    wait(0);
    expect(all).toHaveLength(2);
    wait(5_000);
    last().fails('no-speech');
    last().onend?.();
    wait(5_000);
    expect(all).toHaveLength(2);
    expect(listener.onClose.mock.calls).toEqual([[null]]);
  });
});
