import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** Enough to read small print, a fifth of the size of the original. */
const QUALITY = 0.85;

/** A photo ready to leave: the address of its file, and one that holds it whole. */
export interface PreparedPhoto {
  uri: string;
  preview: string;
}

/**
 * Makes a copy of a photo no longer than `side`. The place and the camera, which phones write in their
 * photos, are not in it.
 */
export async function preparePhoto(uri: string, side: number): Promise<PreparedPhoto> {
  const context = ImageManipulator.manipulate(uri, { maxWidth: side, maxHeight: side });
  try {
    const image = await context.renderAsync();
    const { uri: copy, base64 = '' } = await image.saveAsync({
      base64: true,
      compress: QUALITY,
      format: SaveFormat.JPEG,
    });
    image.release();
    return { uri: copy, preview: `data:image/jpeg;base64,${base64}` };
  } finally {
    context.release();
  }
}
