import type { PreparedPhoto } from './photos';

const QUALITY = 0.85;

const read = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result as string));
    reader.addEventListener('error', () => reject(reader.error ?? new Error('Not readable')));
    reader.readAsDataURL(blob);
  });

export async function preparePhoto(uri: string, side: number): Promise<PreparedPhoto> {
  const image = new Image();
  image.src = uri;
  await image.decode();
  const { naturalWidth, naturalHeight } = image;
  const scale = Math.min(1, side / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  // Without it, what is transparent would become black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const copy = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', QUALITY),
  );
  // An iPhone keeps the memory of a canvas for a while.
  canvas.width = canvas.height = 0;
  if (!copy) throw new Error('No copy');
  return { uri: URL.createObjectURL(copy), preview: await read(copy) };
}
