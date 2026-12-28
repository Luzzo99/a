import { API, MAX_DOCUMENT_BYTES } from '@jarvis/types';
import * as DocumentPicker from 'expo-document-picker';
import { t } from '@/i18n';
import { UserError } from './errors';
import { formWithFile } from './files';
import { refresh } from './query';
import { api } from './session';

/** The formats the server can read. */
const TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/*',
];

/** Lets the user choose a file and sends it. False when nothing was chosen. */
export async function uploadDocument(projectId: string | null): Promise<boolean> {
  const picked = await DocumentPicker.getDocumentAsync({ type: TYPES, base64: false });
  const file = picked.canceled ? undefined : picked.assets[0];
  if (!file) return false;
  // Nobody should wait for a long upload only to learn this from the server.
  if ((file.size ?? 0) > MAX_DOCUMENT_BYTES) throw new UserError(t('documents.tooLarge'));
  // On the phone the file is a copy, whose name is not the one the user knows.
  await api.upload(API.uploadDocument, await formWithFile(file.uri, file.name), {
    query: { name: file.name.slice(0, 255), ...(projectId ? { projectId } : {}) },
  });
  refresh(API.listDocuments, API.listProjects);
  return true;
}
