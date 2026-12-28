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

/** This computer has not even one voice. */
let isMute = false;
/** Some browsers inside other apps have no voice either. */
export const hasVoice = () => 'speechSynthesis' in globalThis && !isMute;

let speaker: HTMLAudioElement | undefined;
/** What the user has already let make a sound, by pressing something. */
const ready = { voice: false, recordings: false };

/**
 * Safari lets a page make a sound only while the user is pressing something. What has already done it
 * once, even in silence, can do it again at any moment: the voice of an answer arrives later. This is
 * true for the voice of the system, and for `recordings`, which are how the voice of the server
 * arrives. These stop the music of the phone, so they are prepared only when they are about to come.
 * Tells whether a silent recording is being played.
 */
export function prepareSound({
  recordings,
  again = false,
}: {
  recordings: boolean;
  again?: boolean;
}): boolean {
  if (!ready.voice || again) {
    ready.voice = true;
    globalThis.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
  }
  if (!recordings || (ready.recordings && !again)) return false;
  ready.recordings = true;
  speaker ??= new Audio();
  speaker.src = URL.createObjectURL(silence());
  void speaker.play().catch(() => undefined);
  return true;
}

/** Whether a voice can begin although nobody is pressing anything now. */
export const canStartAlone = (): boolean => ready.voice;

/**
 * Why the voice of the system says nothing, if it does not. Safari ignores, without saying it, what it
 * is asked before the user has pressed anything.
 */
export function whySilent(): 'refused' | 'mute' | null {
  const voice = globalThis.speechSynthesis;
  if (voice?.speaking || voice?.pending) return null;
  isMute = !voice?.getVoices().length;
  return isMute ? 'mute' : 'refused';
}

/** The browser wants the user to press something first. */
export const isRefusal = (error: unknown): boolean => String(error).includes('NotAllowedError');

/** For a voice that will begin by itself, whatever the user presses first. */
export function prepareVoiceAtFirstPress(): () => void {
  const presses = ['click', 'keydown'] as const;
  const leave = () =>
    presses.forEach((press) => document.removeEventListener(press, onPress, { capture: true }));
  const onPress = () => {
    leave();
    prepareSound({ recordings: false });
  };
  presses.forEach((press) => document.addEventListener(press, onPress, { capture: true }));
  return leave;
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
