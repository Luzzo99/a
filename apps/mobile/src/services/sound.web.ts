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

let speaker: HTMLAudioElement | undefined;

/**
 * Safari lets a page make a sound only while the user is pressing something. An element that has
 * already done it once, even in silence, can do it again at any moment: the voice of an answer
 * arrives later. The same is true for the voice of the system.
 */
export function prepareSound(): void {
  if (speaker) return;
  speaker = new Audio(URL.createObjectURL(silence()));
  void speaker.play().catch(() => undefined);
  globalThis.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
}

/** For the sounds that will start by themselves. */
export function prepareSoundAtFirstPress(): () => void {
  document.addEventListener('click', prepareSound, { capture: true, once: true });
  return () => document.removeEventListener('click', prepareSound, { capture: true });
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
