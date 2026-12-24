import { createAudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { newId } from './id';

/** Only browsers want to know, while the user is pressing something, that a sound will follow. */
export const prepareSound = (): void => undefined;
export const prepareSoundAtFirstPress = (): (() => void) => () => undefined;

/** Plays a recording. The function it returns stops it and frees the space it takes. */
export function playSound(
  data: ArrayBuffer,
  _mimeType: string,
  onEnd: (error: string | null) => void,
): () => void {
  const file = new File(Paths.cache, `voce-${newId()}.mp3`);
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
