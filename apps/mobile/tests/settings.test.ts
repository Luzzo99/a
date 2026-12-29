import { AppError } from '@jarvis/shared';
import { API, DEFAULT_SETTINGS, type UserSettings } from '@jarvis/types';
import { i18n } from '@/i18n';
import { keyOf, queryClient } from '@/services/query';
import { currentSettings, saveSettings } from '@/services/settings';
import { useFeedback } from '@/stores/feedback';
import { signIn } from './support';

/** What the server keeps. */
let stored: UserSettings;
const read = () =>
  queryClient.fetchQuery({
    queryKey: keyOf(API.getSettings),
    queryFn: () => stored,
  });

beforeEach(async () => {
  await i18n.changeLanguage('it');
  queryClient.clear();
  useFeedback.setState({ toasts: [], dialog: null });
  await signIn('settings', 600);
  stored = {
    ...DEFAULT_SETTINGS,
    personality: { style: 'friendly', formal: true, address: 'Capo' },
  };
  server.reset();
  server
    .on(API.getSettings, () => stored)
    .on(API.updateSettings, ({ body }) => (stored = { ...stored, ...(body as UserSettings) }));
});
afterAll(() => queryClient.clear());

describe('the settings', () => {
  it('change only where they were changed, also before they have been read', async () => {
    await saveSettings({ personality: { formal: false } });
    expect(stored.personality).toEqual({ style: 'friendly', formal: false, address: 'Capo' });
    expect(currentSettings()).toEqual(stored);
  });

  it('show a change at once, and the last one of many', async () => {
    await read();
    const answers: (() => void)[] = [];
    server.on(API.updateSettings, ({ body }) => {
      const answer = (stored = { ...stored, ...(body as UserSettings) });
      return new Promise((resolve) => answers.push(() => resolve(answer)));
    });
    const first = saveSettings({ voice: { speed: 1.25 } });
    const second = saveSettings({ voice: { speakReplies: false } });
    while (answers.length < 2) await new Promise(setImmediate);
    const wanted = { voice: 'jarvis', speed: 1.25, speakReplies: false, speakNotices: true };
    expect(currentSettings().voice).toEqual(wanted);
    answers[0]?.();
    await first;
    expect(currentSettings().voice).toEqual(wanted);
    answers[1]?.();
    await second;
    expect(currentSettings().voice).toEqual(wanted);
    expect(stored.voice).toEqual(wanted);
  });

  it('go back when the server refuses the change', async () => {
    await read();
    server.on(API.updateSettings, () => {
      throw new AppError('rate_limited', 'Troppe richieste');
    });
    await saveSettings({ autonomyMode: 'manual' });
    expect(currentSettings()).toEqual(stored);
    expect(useFeedback.getState().toasts).toMatchObject([{ text: 'Troppe richieste' }]);
  });
});
