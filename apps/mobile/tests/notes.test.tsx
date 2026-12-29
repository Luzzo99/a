import { AppError } from '@jarvis/shared';
import { API, type Note } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type * as React from 'react';
import { AppState } from 'react-native';
import type * as SafeArea from 'react-native-safe-area-context';
import NotePage from '../app/notes/[id]';
import Notes from '../app/notes/index';
import { DialogHost } from '@/components/feedback';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { NoteKeeper } from '@/services/notes';
import { queryClient } from '@/services/query';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/services/voice/platform', () => ({ allowMicrophone: jest.fn() }));
/** The ears of a browser, which nobody has until a test gives them. */
let mockCanHear = false;
const mockHeard: {
  onWords: (words: string, settled: boolean) => void;
  finish: jest.Mock;
  close: jest.Mock;
}[] = [];
jest.mock('@/services/voice/ears', () => ({
  useCanHear: () => mockCanHear,
  useOwnEars: () => false,
  openEars: (_language: string, { onWords }: { onWords: (words: string) => void }) => {
    const ears = { onWords, forget: jest.fn(), finish: jest.fn(() => false), close: jest.fn() };
    mockHeard.push(ears);
    return ears;
  },
}));

const { SafeAreaProvider } = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
const show = (page: React.ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
      }}
    >
      <QueryClientProvider client={queryClient}>
        {page}
        <DialogHost />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));

const ID = '5d1a3f9e-6c0b-4b3e-9a55-000000000001';
const note = (values: Partial<Note> = {}): Note => ({
  id: ID,
  text: 'Lista della spesa\nlatte\nuova',
  projectId: null,
  createdAt: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-06-01T10:00:00.000Z',
  ...values,
});
const written = () => [
  ...server.received(API.createNote).map(({ body }) => ['new', body.text]),
  ...server.received(API.updateNote).map(({ body }) => ['again', body.text]),
];

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('notes', 600);
});
beforeEach(async () => {
  jest.clearAllMocks();
  mockCanHear = false;
  mockParams = {};
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  server.reset();
  server
    .on(API.getCapabilities, capabilities)
    .on(API.createNote, () => note())
    .on(API.updateNote, () => note())
    .on(API.listProjects, { items: [] });
  await readCapabilities();
});
afterAll(() => queryClient.clear());

describe('a note that saves itself', () => {
  it('is created once, and changed afterwards', async () => {
    const keeper = new NoteKeeper(null, null);
    keeper.write({ text: 'Uno', projectId: null });
    const first = keeper.save();
    keeper.write({ text: 'Uno e due', projectId: null });
    // The app goes to the background while the first saving is on its way.
    expect(await Promise.all([first, keeper.save(), keeper.save()])).toEqual([true, true, true]);
    expect(written()).toEqual([['new', 'Uno e due']]);
    keeper.write({ text: 'Uno, due e tre', projectId: null });
    await keeper.save();
    expect(written()).toEqual([
      ['new', 'Uno e due'],
      ['again', 'Uno, due e tre'],
    ]);
  });

  it('nothing is written for an empty text, or for one that did not change', async () => {
    await new NoteKeeper(null, null).save();
    const keeper = new NoteKeeper(note(), null);
    await keeper.save();
    keeper.write({ text: '   \n', projectId: null });
    await keeper.save();
    keeper.write({ text: 'Altro', projectId: null });
    keeper.drop();
    await keeper.save();
    expect(written()).toEqual([]);
  });

  it('keeps what it could not save, and tries again when asked', async () => {
    let refuses = true;
    server.on(API.createNote, () => {
      if (refuses) throw new AppError('internal_error', 'Il server non risponde.');
      return note();
    });
    const keeper = new NoteKeeper(null, null);
    keeper.write({ text: 'Importante', projectId: null });
    expect(await keeper.save()).toBe(false);
    const [toast] = useFeedback.getState().toasts;
    expect(toast?.text).toContain('Il server non risponde.');
    refuses = false;
    toast?.onPress?.();
    expect(await keeper.save()).toBe(true);
    expect(server.received(API.createNote)).toHaveLength(2);
  });
});

describe('the page of a note', () => {
  it('saves when it closes, with what was dictated', async () => {
    mockCanHear = true;
    mockParams = { id: 'new' };
    const { unmount } = await show(<NotePage />);
    await fireEvent.changeText(screen.getByLabelText('Nota'), 'Idea per la festa');
    await press('Detta');
    screen.getByRole('button', { name: 'Fine' });
    await act(() => mockHeard.at(-1)?.onWords('palloncini', false));
    await act(() => mockHeard.at(-1)?.onWords('palloncini blu', true));
    expect(screen.getByLabelText('Nota').props.value).toBe('Idea per la festa\npalloncini blu');
    await unmount();
    expect(mockHeard.at(-1)?.close).toHaveBeenCalled();
    await waitFor(() => expect(written()).toEqual([['new', 'Idea per la festa\npalloncini blu']]));
  });

  it('closes with what was said last too', async () => {
    mockCanHear = true;
    mockParams = { id: 'new' };
    await show(<NotePage />);
    await press('Detta');
    await act(() => mockHeard.at(-1)?.onWords('palloncini', false));
    mockHeard.at(-1)?.finish.mockReturnValue(true);
    await press('Fatto');
    expect(mockRouter.back).not.toHaveBeenCalled();
    await act(() => mockHeard.at(-1)?.onWords('Palloncini blu.', true));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(written()).toEqual([['new', 'Palloncini blu.']]);
  });

  it('saves when the phone goes to sleep, and closes only once everything is safe', async () => {
    const change = jest.mocked(AppState.addEventListener);
    server.on(API.getNote, () => note());
    mockParams = { id: ID };
    await show(<NotePage />);
    await fireEvent.changeText(await screen.findByLabelText('Nota'), 'Lista della spesa\npane');
    await act(() => change.mock.calls.forEach(([, listener]) => listener('background')));
    await waitFor(() => expect(written()).toEqual([['again', 'Lista della spesa\npane']]));

    server.offline = true;
    await fireEvent.changeText(screen.getByLabelText('Nota'), 'Lista della spesa\npane\nolio');
    await press('Fatto');
    await waitFor(() => expect(useFeedback.getState().toasts).toHaveLength(1));
    expect(mockRouter.back).not.toHaveBeenCalled();
    server.offline = false;
    await press('Fatto');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(written().at(-1)).toEqual(['again', 'Lista della spesa\npane\nolio']);
  });

  it('says how to dictate where only the keyboard can listen', async () => {
    mockParams = { id: 'new' };
    await show(<NotePage />);
    screen.getByText(/microfono sulla tastiera/);
    expect(screen.queryByRole('button', { name: 'Detta' })).toBeNull();
  });

  it('is deleted after a yes, and does not come back', async () => {
    server.on(API.getNote, () => note()).on(API.deleteNote);
    mockParams = { id: ID };
    const { unmount } = await show(<NotePage />);
    await fireEvent.changeText(await screen.findByLabelText('Nota'), 'Cambiata');
    await press('Elimina nota');
    expect(server.received(API.deleteNote)).toEqual([]);
    await press('Elimina');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    await unmount();
    expect(server.received(API.deleteNote)).toHaveLength(1);
    expect(written()).toEqual([]);
  });
});

describe('the list of the notes', () => {
  it('shows the first line and what follows, and searches', async () => {
    server.on(API.listNotes, ({ query }) => ({
      items: query.search ? [] : [note()],
      nextCursor: null,
    }));
    await show(<Notes />);
    await screen.findByText('Lista della spesa');
    screen.getByText('1 giu · latte uova');
    await fireEvent.press(screen.getByText('Lista della spesa'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/notes/[id]', params: { id: ID } });
    await fireEvent.changeText(screen.getByLabelText('Cerca nelle note'), 'olio');
    await screen.findByText('Nessuna nota con queste parole');
    expect(server.received(API.listNotes).at(-1)?.query).toMatchObject({ search: 'olio' });
  });
});
