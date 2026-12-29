import { AppError } from '@jarvis/shared';
import { API, MAX_ATTACHMENTS, type Attachment, type ImageAttachment } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Composer } from '@/components/composer';
import { DialogHost } from '@/components/feedback';
import { UserMessage } from '@/components/message';
import { useDraft, type Draft } from '@/hooks/use-draft';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/hooks/use-dictation', () => ({
  useDictation: () => ({
    available: false,
    phase: 'idle',
    toggle: jest.fn(),
    stop: jest.fn(),
    finish: () => false,
  }),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
const mockForgotten: string[] = [];
jest.mock('@/services/files', () => ({
  formWithFile: async (uri: string) => {
    const form = new FormData();
    form.append('uri', uri);
    return form;
  },
  forgetFile: (uri: string) => mockForgotten.push(uri),
}));
/** The photos made smaller: which ones, and how much. */
const mockReduced: [string, number][] = [];
jest.mock('@/services/photos', () => ({
  preparePhoto: async (uri: string, side: number) => {
    if (uri.includes('rovinata')) throw new Error('Not a photo');
    mockReduced.push([uri, side]);
    return { uri: `${uri}-ridotta`, preview: `data:image/jpeg;base64,${uri}` };
  },
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
};
const PROJECT = '5d1a3f9e-6c0b-4b3e-9a55-6c0b4b3e9a55';
const idOf = (index: number) => `5d1a3f9e-6c0b-4b3e-9a55-00000000000${index}`;
const photo = (index: number, name: string): ImageAttachment => ({
  kind: 'image',
  id: idOf(index),
  name,
  width: 400,
  height: 300,
});
const contract: Attachment = { kind: 'document', id: idOf(9), name: 'Contratto.pdf' };

const onSend = jest.fn();
let draft: Draft;
function Writing() {
  // eslint-disable-next-line react-hooks/globals -- the tests also act on it from outside
  draft = useDraft(PROJECT);
  return <Composer placeholder="Scrivi" draft={draft} onSend={onSend} />;
}
const show = (element: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <QueryClientProvider client={queryClient}>
        {element}
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const toasts = () => useFeedback.getState().toasts.map(({ text }) => text);

const photosOfPhone = (...names: string[]) =>
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: names.map((name) => ({ uri: `file:///${name}`, fileName: name, width: 1, height: 1 })),
  });
const filesOfPhone = (...files: { name: string; mimeType: string }[]) =>
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: files.map((file) => ({ uri: `file:///${file.name}`, lastModified: 0, ...file })),
  });
const uploaded = () => server.received(API.uploadImage).map(({ query }) => query.name);

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());
beforeEach(() => {
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  mockForgotten.length = 0;
  mockReduced.length = 0;
  server.reset();
  let sent = 0;
  server
    .on(API.getCapabilities, { ...capabilities, images: true })
    .on(API.uploadImage, ({ query }) => photo((sent += 1), query.name ?? ''))
    .on(API.deleteImage)
    .on(API.deleteDocument)
    .on(API.uploadDocument, ({ query }) => ({
      id: contract.id,
      name: query.name ?? '',
      mimeType: 'application/pdf',
      size: 10,
      status: 'processing' as const,
      error: null,
      chunkCount: 0,
      projectId: query.projectId ?? null,
      createdAt: '2026-05-12T10:00:00.000Z',
    }));
});

describe('what goes with a message', () => {
  it('are photos, made smaller and sent before the words', async () => {
    let arrive = (_answer: ImageAttachment) => {};
    server.on(API.uploadImage, ({ query }) =>
      query.name === 'IMG_1.jpg'
        ? new Promise((resolve) => (arrive = resolve))
        : photo(2, query.name ?? ''),
    );
    photosOfPhone('IMG_1.HEIC', 'IMG_2.HEIC');
    await show(<Writing />);
    expect(await button('Invia')).toBeDisabled();
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await screen.findByLabelText('IMG_1.HEIC, invio in corso');
    await waitFor(() => expect(uploaded()).toEqual(['IMG_1.jpg']));
    expect(await button('Invia')).toBeDisabled();
    await act(async () => arrive(photo(1, 'IMG_1.jpg')));
    await screen.findByLabelText('IMG_1.HEIC');
    await screen.findByLabelText('IMG_2.HEIC');
    expect(uploaded()).toEqual(['IMG_1.jpg', 'IMG_2.jpg']);
    expect(mockReduced).toEqual([
      ['file:///IMG_1.HEIC', 2_000],
      ['file:///IMG_2.HEIC', 2_000],
    ]);
    // Nothing of them stays on the phone.
    expect(mockForgotten.toSorted()).toEqual([
      'file:///IMG_1.HEIC',
      'file:///IMG_1.HEIC-ridotta',
      'file:///IMG_2.HEIC',
      'file:///IMG_2.HEIC-ridotta',
    ]);
    // A photo says enough by itself.
    await press('Invia');
    expect(onSend).toHaveBeenCalledWith({
      content: '',
      attachments: [photo(1, 'IMG_1.jpg'), photo(2, 'IMG_2.jpg')],
    });
  });

  it('are smaller where the server is inside the page', async () => {
    server.on(API.getCapabilities, { ...capabilities, images: true, standalone: true });
    photosOfPhone('gatto.jpg');
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await screen.findByLabelText('gatto.jpg');
    expect(mockReduced).toEqual([['file:///gatto.jpg', 1_600]]);
  });

  it('are files too, which go in the project of the conversation', async () => {
    filesOfPhone(
      { name: 'Contratto.pdf', mimeType: 'application/pdf' },
      { name: 'schermata.png', mimeType: 'image/png' },
    );
    await show(<Writing />);
    await press('Allega foto o file');
    await press(/^Scegli un file/);
    await screen.findByLabelText('schermata.png');
    await screen.findByLabelText('Contratto.pdf');
    expect(server.received(API.uploadDocument).map(({ query }) => query)).toEqual([
      { name: 'Contratto.pdf', projectId: PROJECT },
    ]);
    expect(uploaded()).toEqual(['schermata.jpg']);
  });

  it('are only files where nobody can look at photos', async () => {
    server.on(API.getCapabilities, capabilities);
    filesOfPhone({ name: 'Contratto.pdf', mimeType: 'application/pdf' });
    await show(<Writing />);
    await press('Allega un file');
    await screen.findByLabelText('Contratto.pdf');
    const [asked] = jest.mocked(DocumentPicker.getDocumentAsync).mock.lastCall!;
    expect(asked?.type).not.toContain('image/*');
  });

  it('can be taken with the camera, if the user allows it', async () => {
    if (Platform.OS === 'android') jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
    const allow = jest.mocked(ImagePicker.requestCameraPermissionsAsync);
    allow.mockResolvedValueOnce({ granted: false } as never);
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scatta una foto');
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining('fotocamera')]));
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();

    allow.mockResolvedValueOnce({ granted: true } as never);
    jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///1', fileName: 'A1B2-C3D4.jpg', width: 1, height: 1 }],
    });
    await press('Allega foto o file');
    await press('Scatta una foto');
    await screen.findByLabelText('Foto');
    expect(uploaded()).toEqual(['Foto.jpg']);
  });

  it('are not taken with the camera on an Android that would give all the files with it', async () => {
    if (Platform.OS !== 'android') return;
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(28);
    await show(<Writing />);
    await press('Allega foto o file');
    await button('Scegli dalle foto');
    expect(screen.queryByText('Scatta una foto')).toBeNull();
  });

  it('are not too many', async () => {
    photosOfPhone(...Array.from({ length: MAX_ATTACHMENTS + 2 }, (_, index) => `${index}.jpg`));
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await waitFor(() => expect(uploaded()).toHaveLength(MAX_ATTACHMENTS));
    expect(toasts()).toEqual(['Puoi allegare al massimo 6 file a un messaggio']);
    expect(mockForgotten).toContain('file:///7.jpg');
    // Not even one more.
    await press('Allega foto o file');
    expect(screen.queryByText('Scegli dalle foto')).toBeNull();
  });

  it('can be sent again, or taken away, when something goes wrong', async () => {
    server.on(API.uploadImage, () => {
      throw new AppError('payload_too_large', 'La foto supera i 5 MB');
    });
    photosOfPhone('gatto.jpg', 'rovinata.jpg');
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await button('gatto.jpg, non inviato: riprova');
    await button('rovinata.jpg, non inviato: riprova');
    expect(toasts()).toEqual([
      'La foto supera i 5 MB',
      'Questa foto non si può aprire: provane un’altra',
    ]);
    expect(await button('Invia')).toBeDisabled();

    server.on(API.uploadImage, photo(1, 'gatto.jpg'));
    await press('gatto.jpg, non inviato: riprova');
    await screen.findByLabelText('gatto.jpg');
    await press('Togli rovinata.jpg');
    expect(await button('Invia')).toBeEnabled();
  });

  it('leave the server when they are taken away before the message', async () => {
    photosOfPhone('gatto.jpg');
    filesOfPhone({ name: 'Contratto.pdf', mimeType: 'application/pdf' });
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await screen.findByLabelText('gatto.jpg');
    await press('Allega foto o file');
    await press(/^Scegli un file/);
    await screen.findByLabelText('Contratto.pdf');
    await press('Togli gatto.jpg');
    await press('Togli Contratto.pdf');
    await waitFor(() => expect(server.received(API.deleteDocument)).toHaveLength(1));
    expect(server.received(API.deleteImage).map(({ params }) => params)).toEqual([{ id: idOf(1) }]);
    expect(screen.queryByLabelText('gatto.jpg')).toBeNull();

    // The document of a message that perhaps has left is not touched.
    await act(async () => draft.restore({ content: 'Leggilo', attachments: [contract] }));
    expect(screen.getByLabelText('Scrivi')).toHaveProp('value', 'Leggilo');
    await press('Togli Contratto.pdf');
    await waitFor(() => expect(screen.queryByLabelText('Contratto.pdf')).toBeNull());
    expect(server.received(API.deleteDocument)).toHaveLength(1);
  });

  it('do not arrive after they have been taken away', async () => {
    let arrive = (_answer: ImageAttachment) => {};
    server.on(API.uploadImage, () => new Promise((resolve) => (arrive = resolve)));
    photosOfPhone('gatto.jpg');
    await show(<Writing />);
    await press('Allega foto o file');
    await press('Scegli dalle foto');
    await waitFor(() => expect(uploaded()).toHaveLength(1));
    await press('Togli gatto.jpg');
    await act(async () => arrive(photo(1, 'gatto.jpg')));
    expect(screen.queryByLabelText(/gatto/)).toBeNull();
    expect(toasts()).toEqual([]);
  });
});

describe('a message with something', () => {
  it('shows the photos, which open as large as the screen', async () => {
    server.on(API.getImage, new ArrayBuffer(4) as never);
    await show(<UserMessage content="" attachments={[photo(1, 'gatto.jpg')]} />);
    expect(screen.queryByLabelText(/^Tu/)).toBeNull();
    await press('Apri gatto.jpg');
    const large = await screen.findByRole('image', { name: 'gatto.jpg' });
    expect(large.props.source.uri).toMatch(/^data:.*;base64,AAAAAA==$/);
    await press('Chiudi');
    await waitFor(() => expect(screen.queryByRole('image', { name: 'gatto.jpg' })).toBeNull());
    // It is asked once, however many times it is looked at.
    await press('Apri gatto.jpg');
    await screen.findByRole('image', { name: 'gatto.jpg' });
    expect(server.received(API.getImage)).toHaveLength(1);
  });

  it('says when a photo is no longer there', async () => {
    server.on(API.getImage, () => {
      throw new AppError('not_found', 'Foto non trovata');
    });
    await show(<UserMessage content="Chi è?" attachments={[photo(1, 'gatto.jpg')]} />);
    screen.getByText('Chi è?');
    await press('Apri gatto.jpg');
    await screen.findByText('Questa foto non si può più aprire');
  });

  it('leads to the documents', async () => {
    await show(<UserMessage content="Leggilo" attachments={[contract]} />);
    fireEvent.press(screen.getByRole('link', { name: 'Apri Contratto.pdf' }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/documents/[id]',
      params: { id: contract.id },
    });
  });
});
