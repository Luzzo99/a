import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** A form with one file of the phone in it. */
export async function formWithFile(uri: string, _name: string): Promise<FormData> {
  const form = new FormData();
  form.append('file', new File(uri) as unknown as Blob);
  return form;
}

/** A form with a file that is only in the memory of the app. */
export function formWithData(data: Uint8Array<ArrayBuffer>, name: string, type: string): FormData {
  const form = new FormData();
  // Phones cannot make a `Blob` out of numbers, but this is all that is read of it.
  form.append('file', { name, type, bytes: () => Promise.resolve(data) } as unknown as Blob);
  return form;
}

/** Throws away the copy of a file made to send it. */
export function forgetFile(uri: string): void {
  try {
    new File(uri).delete();
  } catch {
    // The phone has done it already.
  }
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
