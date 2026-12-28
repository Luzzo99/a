import { isAppError } from '@jarvis/shared';
import { API, type Attachment } from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import { t } from '@/i18n';
import { readCapabilities } from './capabilities';
import { sendDocument } from './documents';
import { UserError } from './errors';
import { forgetFile, formWithFile } from './files';
import { preparePhoto } from './photos';
import type { PickedFile } from './picker';
import { call, keyOf, queryClient, refresh } from './query';
import { api } from './session';

/** The longest side of a photo. Where everything stays in the browser there is less room for them. */
const SIDE = 2_000;
const SIDE_IN_PAGE = 1_600;

const keyOfPhoto = (id: string) => keyOf(API.getImage, { params: { id } });

/** The address of a photo already sent, which holds it whole: a link could not say who asks for it. */
export const usePhoto = (id: string) =>
  useQuery({
    queryKey: keyOfPhoto(id),
    queryFn: async ({ signal }) => {
      const { data, mimeType } = await api.download(API.getImage, { params: { id } }, { signal });
      return `data:${mimeType};base64,${toBase64(new Uint8Array(data))}`;
    },
    staleTime: Infinity,
  });

/** How many bytes become letters together: a function does not accept many more arguments. */
const PIECE = 8_192;

function toBase64(data: Uint8Array): string {
  let letters = '';
  for (let start = 0; start < data.length; start += PIECE) {
    letters += String.fromCharCode(...data.subarray(start, start + PIECE));
  }
  return btoa(letters);
}

async function sendPhoto({ uri, name }: PickedFile, signal: AbortSignal): Promise<Attachment> {
  const { standalone } = await readCapabilities();
  const copy = await preparePhoto(uri, standalone ? SIDE_IN_PAGE : SIDE).catch((cause) => {
    throw new UserError(t('attachments.unreadable'), { cause });
  });
  try {
    const query = { name: name.replace(/\.\w+$/, '').slice(0, 200) + '.jpg' };
    const form = await formWithFile(copy.uri, query.name);
    const sent = await api.upload(API.uploadImage, form, { query }, { signal });
    queryClient.setQueryData(keyOfPhoto(sent.id), copy.preview);
    return sent;
  } finally {
    forgetFile(copy.uri);
  }
}

/** One after the other: reducing a photo takes all the strength of a phone. */
let line: Promise<unknown> = Promise.resolve();

/** Sends a file to the server, where a message will find it. */
export function sendFile(
  file: PickedFile,
  projectId: string | null,
  signal: AbortSignal,
): Promise<Attachment> {
  const sending = line.then(async (): Promise<Attachment> => {
    if (signal.aborted) throw new Error('Taken away');
    if (file.kind === 'image') return sendPhoto(file, signal);
    const { id, name } = await sendDocument(file, projectId, { signal });
    return { kind: 'document', id, name };
  });
  line = sending.catch(() => undefined);
  return sending;
}

/** Takes back a file that no message has with it. */
export async function withdrawFile({ kind, id }: Attachment): Promise<void> {
  try {
    await call(kind === 'image' ? API.deleteImage : API.deleteDocument, { params: { id } });
    if (kind === 'document') refresh(API.listDocuments, API.listProjects);
  } catch (error) {
    // What the server does not have any more is what was wanted.
    if (!isAppError(error) || error.code !== 'not_found') throw error;
  }
}
