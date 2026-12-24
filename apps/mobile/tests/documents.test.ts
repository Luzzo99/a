import { API, MAX_DOCUMENT_BYTES, type Document } from '@jarvis/types';
import * as DocumentPicker from 'expo-document-picker';
import { i18n } from '@/i18n';
import { uploadDocument } from '@/services/documents';
import { signIn } from './support';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('@/services/files', () => ({ formWithFile: async () => new FormData() }));

const PROJECT = '5d1a3f9e-6c0b-4b3e-9a55-6c0b4b3e9a55';
const document: Document = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  name: 'Contratto.pdf',
  mimeType: 'application/pdf',
  size: 1_000,
  status: 'processing',
  error: null,
  chunkCount: 0,
  projectId: null,
  createdAt: '2026-05-12T10:00:00.000Z',
};
const choose = (file: object | null) =>
  jest
    .mocked(DocumentPicker.getDocumentAsync)
    .mockResolvedValue(
      (file
        ? { canceled: false, assets: [{ uri: 'file:///copia', name: 'Contratto.pdf', ...file }] }
        : { canceled: true, assets: null }) as DocumentPicker.DocumentPickerResult,
    );
const sent = () => server.received(API.uploadDocument).map(({ query }) => query);

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  server.reset();
  server.on(API.uploadDocument, document);
});

describe('a document of the user', () => {
  it('is sent with the name the user knows', async () => {
    choose({ size: 1_000 });
    await expect(uploadDocument(PROJECT)).resolves.toBe(true);
    expect(sent()).toEqual([{ name: 'Contratto.pdf', projectId: PROJECT }]);
  });

  it('never leaves when nothing was chosen', async () => {
    choose(null);
    await expect(uploadDocument(null)).resolves.toBe(false);
    expect(sent()).toEqual([]);
  });

  it('is refused at once when it is too large', async () => {
    choose({ size: MAX_DOCUMENT_BYTES + 1 });
    await expect(uploadDocument(null)).rejects.toThrow('Il documento supera i 10 MB');
    expect(sent()).toEqual([]);
    // Some phones do not know the size: then the server decides.
    choose({});
    await expect(uploadDocument(null)).resolves.toBe(true);
  });
});
