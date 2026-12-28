import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { choose } from '@/stores/feedback';
import { DOCUMENT_TYPES } from './documents';
import { UserError } from './errors';

/** Something chosen on the phone or in the browser, not sent yet. */
export interface PickedFile {
  kind: 'image' | 'document';
  uri: string;
  name: string;
  /** Not every phone knows it. */
  size?: number | undefined;
}

export interface Wanted {
  /** Whether photos can be sent too. */
  photos: boolean;
  limit: number;
}

/** An iPhone opens nothing over a window that is still closing. */
const CLOSING_MS = Platform.OS === 'ios' ? 500 : 0;

/** Before its tenth version Android wants to know about all the files, only to take a photo. */
const hasCamera = () => Platform.OS !== 'android' || Platform.Version >= 29;

const photosIn = ({ assets }: ImagePicker.ImagePickerResult): PickedFile[] =>
  (assets ?? []).map(({ uri, fileName }) => ({
    kind: 'image',
    uri,
    name: fileName ?? t('attachments.photoName'),
  }));

async function takePhoto(): Promise<PickedFile[]> {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync();
  if (!granted) throw new UserError(t('attachments.noCamera'));
  const taken = photosIn(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] }));
  // The phone calls it with a long code.
  return taken.map((photo) => ({ ...photo, name: t('attachments.photoName') }));
}

const pickPhotos = async (limit: number) =>
  photosIn(
    await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: limit,
      orderedSelection: true,
    }),
  );

async function pickDocuments(photos: boolean): Promise<PickedFile[]> {
  const { assets } = await DocumentPicker.getDocumentAsync({
    type: photos ? ['image/*', ...DOCUMENT_TYPES] : DOCUMENT_TYPES,
    multiple: true,
    base64: false,
  });
  return (assets ?? []).map(({ uri, name, size, mimeType }) => ({
    kind: mimeType?.startsWith('image/') ? 'image' : 'document',
    uri,
    name,
    size,
  }));
}

/** Lets the user choose what to send. Empty when nothing was chosen. */
export async function pickFiles({ photos, limit }: Wanted): Promise<PickedFile[]> {
  // The sheet that a browser opens on a phone already offers the camera and the photos.
  if (Platform.OS === 'web' || !photos) return pickDocuments(photos);
  const from = await choose({
    title: t('attachments.add'),
    choices: [
      ...(hasCamera() ? [{ value: 'camera' as const, label: t('attachments.camera') }] : []),
      { value: 'photos' as const, label: t('attachments.photos') },
      {
        value: 'files' as const,
        label: t('attachments.files'),
        description: t('attachments.filesText'),
      },
    ],
  });
  await new Promise((resolve) => setTimeout(resolve, CLOSING_MS));
  if (from === 'camera') return takePhoto();
  if (from === 'photos') return pickPhotos(limit);
  return from === 'files' ? pickDocuments(true) : [];
}
