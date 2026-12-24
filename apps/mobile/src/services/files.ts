import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Something the audio player can open. `dispose` frees the space it takes. */
export function keepAudio(data: ArrayBuffer, _mimeType: string) {
  const file = new File(Paths.cache, `voce-${randomUUID()}.mp3`);
  file.create();
  file.write(new Uint8Array(data));
  return { uri: file.uri, dispose: () => file.delete() };
}

/** A form with one file of the phone in it. */
export async function formWithFile(uri: string, _name: string): Promise<FormData> {
  const form = new FormData();
  form.append('file', new File(uri) as unknown as Blob);
  return form;
}

/** Opens the sheet of the system, from which the user keeps the file or sends it to another app. */
export async function saveFile(data: ArrayBuffer, name: string, mimeType: string): Promise<void> {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.write(new Uint8Array(data));
  try {
    await Sharing.shareAsync(file.uri, { mimeType });
  } finally {
    file.delete();
  }
}
