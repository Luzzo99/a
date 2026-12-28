import { createAudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { newId } from './id';

/** Phones can always speak. */
export const hasVoice = () => true;

/** Only browsers want to know, while the user is pressing something, that a sound will follow. */
export const prepareSound = (_options: { recordings: boolean; again?: boolean }): void => undefined;
export const prepareVoiceAtFirstPress = (): (() => void) => () => undefined;

/** Nor do phones keep a voice silent until the user presses something. */
export const canStartAlone = () => true;
export const whySilent = (): 'refused' | 'mute' | null => null;
export const isRefusal = (_error: unknown) => false;

/** Plays a recording. The function it returns stops it and frees the space it takes. */
export function playSound(
  data: ArrayBuffer,
  mimeType: string,
  onEnd: (error: string | null) => void,
): () => void {
  // Players tell what a file is from its name.
  const file = new File(Paths.cache, `voce-${newId()}.${/wav/.test(mimeType) ? 'wav' : 'mp3'}`);
  file.create();
  file.write(new Uint8Array(data));
  const player = createAudioPlayer({ uri: file.uri });
  player.addListener('playbackStatusUpdate', ({ didJustFinish, error }) => {
    if (didJustFinish || error) onEnd(error);
  });
  player.play();
  return () => {
    player.remove();
    file.delete();
  };
}
