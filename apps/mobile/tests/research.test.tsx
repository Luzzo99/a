import { AppError } from '@jarvis/shared';
import {
  API,
  DEFAULT_SETTINGS,
  NO_CITATIONS,
  type Citations,
  type Document,
  type Message,
  type Offers,
  type Search,
  type Source,
} from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import type * as React from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import More from '../app/(tabs)/more';
import DocumentPage from '../app/documents/[id]';
import SearchPage from '../app/searches/[id]';
import Searches from '../app/searches/index';
import { DialogHost } from '@/components/feedback';
import { Markdown } from '@/components/markdown';
import { MessageItem } from '@/components/message';
import { Sources } from '@/components/sources';
import { i18n } from '@/i18n';
import { readCapabilities } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { send } from '@/stores/chat';
import { useFeedback } from '@/stores/feedback';
import { capabilities, signIn } from './support';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  // The imports come before the line above.
  get router() {
    return mockRouter;
  },
  Link: () => null,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/stores/chat', () => ({
  ...jest.requireActual<object>('@/stores/chat'),
  send: jest.fn(),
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
const toasts = () => useFeedback.getState().toasts.map(({ tone, text }) => [tone, text]);

const id = (number: number) => `5d1a3f9e-6c0b-4b3e-9a55-${String(number).padStart(12, '0')}`;
const NEWS = 'https://www.ansa.it/bonus';
const LAW = 'https://www.agenziaentrate.gov.it/bonus-mobili';
const FORUM = 'https://www.reddit.com/r/italia/comments/1';
const INVENTED = 'https://www.agenziaentrate.gov.it/modulo-inventato';

const source = (url: string, read = false): Source => ({ url, title: `Pagina di ${url}`, read });
const citations = (values: Partial<Citations>): Citations => ({ ...NO_CITATIONS, ...values });
const message = (values: Partial<Message> = {}): Message => ({
  id: id(1),
  conversationId: id(2),
  role: 'assistant',
  content: 'Sì, c’è ancora.',
  agentId: 'personal',
  runId: id(3),
  source: 'text',
  attachments: [],
  activities: [],
  correction: null,
  citations: NO_CITATIONS,
  createdAt: '2026-06-01T10:00:00.000Z',
  ...values,
});
const search = (values: Partial<Search> = {}): Search => ({
  id: id(4),
  query: 'bonus mobili 2027',
  answer: 'Resta al **50%**.',
  sources: [source(LAW), source(NEWS)],
  conversationId: id(2),
  createdAt: '2026-06-01T10:00:00.000Z',
  ...values,
});

const offers = (values: Partial<Offers> = {}) => {
  const compared = {
    product: 'Cuffie Modello X',
    currency: 'EUR',
    offers: [
      { shop: 'Negozio Uno', price: 89.9, shipping: 4.99, url: 'https://uno.example/x' },
      { shop: 'Negozio Due', price: 94, shipping: 0, url: 'https://due.example/x', note: 'nere' },
      { shop: 'Negozio Tre', price: 92.5, shipping: null, url: 'https://tre.example/x' },
      { shop: 'Affare', price: 39.9, shipping: 0, url: 'https://affare.example/x' },
    ],
    ...values,
  };
  return `Ecco:\n\n\`\`\`offers\n${JSON.stringify(compared)}\n\`\`\``;
};
/** What is written in each row of the comparison. */
const rows = () => screen.getAllByRole('link').map((row) => textOf(row).replaceAll('\u00a0', ' '));
type Node = ReturnType<typeof screen.getByText>;
const textOf = (node: Node): string =>
  node.children
    .map((child) => (typeof child === 'string' ? child : textOf(child)))
    .filter(Boolean)
    .join('|');

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn('research', 600);
});
beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = {};
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  server.reset();
  server
    .on(API.getCapabilities, { ...capabilities, webSearch: true })
    .on(API.getSettings, DEFAULT_SETTINGS);
  await readCapabilities();
});
afterAll(() => queryClient.clear());

describe('the sources of an answer', () => {
  it('say where they come from, and which ones JARVIS has read', async () => {
    await show(
      <Sources
        text=""
        citations={citations({ sources: [source(LAW, true), source(NEWS), source(FORUM)] })}
      />,
    );
    expect(screen.getAllByRole('link').map(textOf)).toEqual([
      `agenziaentrate.gov.it|Pagina di ${LAW}|Istituzione · letta da JARVIS`,
      `ansa.it|Pagina di ${NEWS}|Giornale`,
      `reddit.com|Pagina di ${FORUM}|Scritto dagli utenti`,
    ]);
    expect(screen.queryByText(/Una sola fonte|Solo testi/)).toBeNull();
    // Nobody is taken to a page without seeing which one it is.
    await fireEvent.press(screen.getByText('ansa.it'));
    await screen.findByText(NEWS);
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
    await press('Apri');
    await waitFor(() => expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(NEWS));
  });

  it('come with a word of caution when they are few, or only opinions', async () => {
    const { rerender } = await render(
      <Sources text="" citations={citations({ sources: [source(NEWS)] })} />,
    );
    screen.getByText(/^Una sola fonte/);
    // A page that was read whole is worth more than a line in a list of results.
    await rerender(<Sources text="" citations={citations({ sources: [source(NEWS, true)] })} />);
    expect(screen.queryByText(/^Una sola fonte/)).toBeNull();
    await rerender(<Sources text="" citations={citations({ sources: [source(FORUM)] })} />);
    screen.getByText(/^Solo testi scritti dagli utenti/);
    expect(screen.queryByText(/^Una sola fonte/)).toBeNull();
    await rerender(<Sources text="Ciao" citations={NO_CITATIONS} />);
    expect(screen.toJSON()).toBeNull();
  });

  it('do not include an address that nobody has seen, which stands out', async () => {
    const content = `Il modulo è [qui](${INVENTED}), la notizia [là](${NEWS}).`;
    await show(
      <MessageItem
        message={message({
          content,
          citations: citations({ sources: [source(NEWS)], unverifiedLinks: [INVENTED] }),
        })}
      />,
    );
    screen.getByText(/l’indirizzo segnato con ⚠/);
    screen.getByText('là');
    await fireEvent.press(screen.getByText('qui ⚠\uFE0E'));
    await screen.findByText(new RegExp(`^${INVENTED}\\s+JARVIS non lo ha trovato`));
  });
});

describe('a comparison of prices', () => {
  const doubts = citations({
    unverifiedLinks: ['https://affare.example/x'],
    unverifiedPrices: ['https://affare.example/x'],
  });

  it('puts the cheapest first, with its costs, and never rewards a price nobody has read', async () => {
    await render(<Markdown text={offers()} citations={doubts} at="2026-06-01T08:30:00.000Z" />);
    screen.getByLabelText('Cuffie Modello X');
    expect(rows()).toEqual([
      'Affare|Da verificare|39,90 €|spedizione gratuita',
      'Negozio Tre|92,50 €|spedizione non indicata',
      'Negozio Due|nere|Il più basso|94,00 €|spedizione gratuita',
      'Negozio Uno|94,89 €|89,90 € + 4,99 € di spedizione|+0,89 €',
    ]);
    screen.getByText(/^Quelli da verificare non compaiono/);
    screen.getByText(/^Prezzi letti il 1 giugno 2026 alle \d+:30: possono essere cambiati\.$/);
  });

  it('says when shipping is missing even from the lowest price', async () => {
    const unknown = [12, 10].map((price) => ({
      shop: `Da ${price}`,
      price,
      shipping: null,
      url: `https://a${price}.example/`,
      note: '',
    }));
    const { rerender } = await render(<Markdown text={offers({ offers: unknown })} />);
    expect(rows()).toEqual([
      'Da 10|Il più basso, senza spedizione|10,00 €|spedizione non indicata',
      'Da 12|12,00 €|spedizione non indicata|+2,00 €',
    ]);
    // Alone, it is not the lowest of anything.
    await rerender(<Markdown text={offers({ offers: unknown.slice(1) })} />);
    expect(rows()).toEqual(['Da 10|10,00 €|spedizione non indicata']);
    expect(screen.queryByText(/Prezzi letti/)).toBeNull();
  });

  it('shows where it leads, and warns about an address that may not exist', async () => {
    await show(<Markdown text={offers()} citations={doubts} />);
    await fireEvent.press(screen.getByText('Affare'));
    await screen.findByText(/^https:\/\/affare\.example\/x\s+JARVIS non lo ha trovato/);
    await press('Annulla');
    await fireEvent.press(screen.getByText('Negozio Due'));
    await screen.findByText('https://due.example/x');
    await press('Apri');
    await waitFor(() =>
      expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://due.example/x'),
    );
  });

  it('waits for its end, and shows as text what cannot be drawn', async () => {
    const half = offers().slice(0, -30);
    const { rerender } = await render(<Markdown text={half} live />);
    screen.getByText('Preparo il confronto dei prezzi…');
    await rerender(<Markdown text={half} />);
    screen.getByText(/"Cuffie Modello X"/);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('an answer to keep', () => {
  const saved: Document = {
    id: id(9),
    name: 'Cuffie.md',
    mimeType: 'text/markdown',
    size: 300,
    status: 'processing',
    error: null,
    chunkCount: 1,
    projectId: null,
    createdAt: '2026-06-01T10:00:00.000Z',
  };

  it('is saved once among the documents, and opened from there', async () => {
    let answer = () => {};
    server.on(API.saveAnswer, async () => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return saved;
    });
    await show(<MessageItem message={message()} />);
    await press('Salva nei documenti');
    // A second touch while it is on its way.
    await press('Salva nei documenti');
    await act(() => answer());
    await waitFor(() =>
      expect(toasts()).toEqual([['success', 'Salvata nei documenti. Tocca per aprirla.']]),
    );
    expect(server.received(API.saveAnswer).map(({ body }) => body)).toEqual([
      { kind: 'message', id: id(1) },
    ]);
    useFeedback.getState().toasts[0]?.onPress?.();
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/documents/[id]',
      params: { id: saved.id },
    });
  });

  it('says why it was not saved, and can be saved again', async () => {
    server.on(API.saveAnswer, () => {
      throw new AppError('quota_exceeded', 'Non c’è più spazio.');
    });
    await show(<MessageItem message={message()} />);
    await press('Salva nei documenti');
    await waitFor(() => expect(toasts()).toEqual([['error', 'Non c’è più spazio.']]));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Salva nei documenti' })).toBeEnabled(),
    );
  });

  it('is copied with its prices as a table, which can be read anywhere', async () => {
    await show(<MessageItem message={message({ content: offers() })} />);
    await press('Copia');
    await waitFor(() => expect(toasts()).toEqual([['info', 'Copiato']]));
    const [[text = ''] = []] = jest.mocked(Clipboard.setStringAsync).mock.calls;
    expect(text).not.toContain('```');
    expect(text.replaceAll('\u00a0', ' ')).toContain(
      '| [Negozio Due](https://due.example/x) | 94,00 € | gratuita | 94,00 € | nere |',
    );
  });

  it('is shown in the documents as it was in the chat', async () => {
    mockParams = { id: saved.id };
    const document: Document = { ...saved, status: 'ready' };
    server.on(API.readDocument, ({ query }) =>
      // The parts of a document end anywhere.
      query.offset === '0'
        ? { document, text: '# Cuffie\n\n| Negozio | Pr', nextOffset: 20 }
        : { document, text: 'ezzo |\n|---|---|\n| Uno | 9 € |', nextOffset: null },
    );
    await show(<DocumentPage />);
    await press('Mostra altri');
    await screen.findByText('Prezzo');
    for (const text of ['Cuffie', 'Negozio', 'Uno', '9 €']) screen.getByText(text);
  });
});

describe('the searches', () => {
  it('are listed with the pages they found, and looked through', async () => {
    server.on(API.listSearches, ({ query }) => ({
      items: query.search
        ? []
        : [search(), search({ id: id(5), query: 'treni', sources: [source(NEWS)] })],
      nextCursor: null,
    }));
    await show(<Searches />);
    await screen.findByText('bonus mobili 2027');
    screen.getByText(/ · 2 pagine$/);
    screen.getByText(/ · 1 pagina$/);
    await fireEvent.press(screen.getByText('treni'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/searches/[id]',
      params: { id: id(5) },
    });
    await fireEvent.changeText(screen.getByLabelText('Cerca nelle ricerche'), 'aerei');
    await screen.findByText('Nessuna ricerca con queste parole');
    expect(server.received(API.listSearches).at(-1)?.query).toMatchObject({ search: 'aerei' });
  });

  it('are all deleted only after a yes', async () => {
    let items = [search()];
    server
      .on(API.listSearches, () => ({ items, nextCursor: null }))
      .on(API.clearSearches, () => {
        items = [];
        return undefined;
      });
    await show(<Searches />);
    await screen.findByText('bonus mobili 2027');
    await press('Elimina tutte le ricerche');
    screen.getByText(/Le conversazioni restano/);
    expect(server.received(API.clearSearches)).toEqual([]);
    await press('Elimina');
    await screen.findByText('Nessuna ricerca');
    expect(server.received(API.clearSearches)).toHaveLength(1);
    // There is nothing left to delete, nor to look through.
    expect(screen.queryByRole('button', { name: 'Elimina tutte le ricerche' })).toBeNull();
    expect(screen.queryByLabelText('Cerca nelle ricerche')).toBeNull();
  });

  it('say that they are not kept while the memory is off', async () => {
    server
      .on(API.listSearches, { items: [], nextCursor: null })
      .on(API.getSettings, { ...DEFAULT_SETTINGS, memoryEnabled: false });
    await show(<Searches />);
    await screen.findByText(/^La memoria è spenta/);
    screen.getByText('Nessuna ricerca');
  });

  it('show what was found then, and can be repeated', async () => {
    mockParams = { id: id(4) };
    server.on(API.getSearch, search()).on(API.createConversation, {
      id: id(7),
      title: null,
      agentId: 'research',
      projectId: null,
      archived: false,
      lastMessagePreview: null,
      lastMessageAt: null,
      createdAt: '2026-06-01T10:00:00.000Z',
    });
    await show(<SearchPage />);
    await screen.findByText('bonus mobili 2027');
    screen.getByText('50%');
    screen.getByText('agenziaentrate.gov.it');
    await press('Apri la conversazione');
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/chat/[id]',
      params: { id: id(2) },
    });
    await press('Cerca di nuovo');
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(server.received(API.createConversation)[0]?.body).toMatchObject({ agentId: 'research' });
    expect(jest.mocked(send).mock.calls[0]).toEqual([
      id(7),
      {
        content: 'Cerca di nuovo sul web «bonus mobili 2027» e dimmi che cosa è cambiato.',
        attachments: [],
      },
    ]);
  });

  it('are deleted one at a time from their page', async () => {
    mockParams = { id: id(4) };
    server.on(API.getSearch, search({ answer: '', conversationId: null })).on(API.deleteSearch);
    await show(<SearchPage />);
    await screen.findByText('Di questa ricerca restano solo le pagine trovate.');
    expect(screen.queryByRole('button', { name: 'Apri la conversazione' })).toBeNull();
    await press('Elimina ricerca');
    expect(server.received(API.deleteSearch)).toEqual([]);
    await press('Elimina');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(server.received(API.deleteSearch)).toHaveLength(1);
  });

  it('are offered only where JARVIS can search', async () => {
    const { unmount } = await show(<More />);
    await screen.findByText('Ricerche');
    await unmount();
    queryClient.clear();
    server.on(API.getCapabilities, capabilities);
    await readCapabilities();
    await show(<More />);
    await screen.findByText('Documenti');
    expect(screen.queryByText('Ricerche')).toBeNull();
  });
});
