import { API, MAX_DOCUMENT_BYTES, type Document } from '@jarvis/types';
import * as DocumentPicker from 'expo-document-picker';
import { t } from '@/i18n';
import { UserError } from './errors';
import { formWithFile } from './files';
import { refresh } from './query';
import { api } from './session';

/** The formats the server can read. */
export const DOCUMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/*',
];

/** Lets the user choose a file and sends it. False when nothing was chosen. */
export async function uploadDocument(projectId: string | null): Promise<boolean> {
  const picked = await DocumentPicker.getDocumentAsync({ type: DOCUMENT_TYPES, base64: false });
  const file = picked.canceled ? undefined : picked.assets[0];
  if (!file) return false;
  await sendDocument(file, projectId);
  return true;
}

export async function sendDocument(
  { uri, name, size = 0 }: { uri: string; name: string; size?: number | undefined },
  projectId: string | null,
  options?: { signal: AbortSignal },
): Promise<Document> {
  // Nobody should wait for a long upload only to learn this from the server.
  if (size > MAX_DOCUMENT_BYTES) throw new UserError(t('documents.tooLarge'));
  // On the phone the file is a copy, whose name is not the one the user knows.
  const query = { name: name.slice(0, 255), ...(projectId ? { projectId } : {}) };
  const form = await formWithFile(uri, name);
  const document = await api.upload(API.uploadDocument, form, { query }, options);
  refresh(API.listDocuments, API.listProjects);
  return document;
}
