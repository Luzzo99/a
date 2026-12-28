/** A tenth of a second of silence: the beginning of a WAV file and its 800 samples of 8 bits. */
const silence = () =>
  new Blob(
    [
      Uint8Array.from(
        atob('UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAAA='),
        (character) => character.charCodeAt(0),
      ),
      new Uint8Array(800).fill(128),
    ],
    { type: 'audio/wav' },
  );

/** Some browsers inside other apps have no voice. */
export const hasVoice = () => 'speechSynthesis' in globalThis;

let speaker: HTMLAudioElement | undefined;

/**
 * Safari lets a page make a sound only while the user is pressing something. An element that has
 * already done it once, even in silence, can do it again at any moment: the voice of an answer
 * arrives later. The same is true for the voice of the system.
 */
export function prepareSound(again = false): void {
  if (speaker && !again) return;
  speaker ??= new Audio();
  speaker.src = URL.createObjectURL(silence());
  void speaker.play().catch(() => undefined);
  globalThis.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
}

/**
 * Whether the voice of the system is not going to speak: Safari ignores, without saying it, what it is
 * asked before the user has pressed anything.
 */
export function isKeptSilent(): boolean {
  const { speaking = false, pending = false } = globalThis.speechSynthesis ?? {};
  return !speaking && !pending;
}

/** The browser wants the user to press something first. */
export const isRefusal = (error: unknown): boolean => String(error).includes('NotAllowedError');

/** For the sounds that will start by themselves. */
export function prepareSoundAtFirstPress(): () => void {
  const onPress = () => prepareSound();
  document.addEventListener('click', onPress, { capture: true, once: true });
  return () => document.removeEventListener('click', onPress, { capture: true });
}

/** Plays a recording. The function it returns stops it and frees the space it takes. */
export function playSound(
  data: ArrayBuffer,
  mimeType: string,
  onEnd: (error: string | null) => void,
): () => void {
  const audio = (speaker ??= new Audio());
  const uri = URL.createObjectURL(new Blob([data], { type: mimeType }));
  const failed = (error: unknown) => onEnd(String(error));
  audio.onended = () => onEnd(null);
  audio.src = uri;
  audio.play().catch(failed);
  return () => {
    audio.onended = null;
    audio.pause();
    URL.revokeObjectURL(uri);
  };
}
