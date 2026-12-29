import { API } from '@jarvis/types';
import { Platform } from 'react-native';
import { i18n } from '@/i18n';
import { readCapabilitiesAgain } from '@/services/capabilities';
import { queryClient } from '@/services/query';
import { whyDeaf } from '@/services/voice/deafness';
import type { Deafness } from '@/services/voice/ears';
import { capabilities, signIn } from './support';

/** Why JARVIS cannot hear, and what one can do about it on this device. */

let mockHasMouse = false;
jest.mock('@/services/voice/platform', () => ({
  get hasMouse() {
    return mockHasMouse;
  },
}));
let mockIsApplePhone = true;
jest.mock('@/services/device', () => ({
  ...jest.requireActual<object>('@/services/device'),
  isApplePhone: () => mockIsApplePhone,
}));

const on = async (
  device: 'iPhone' | 'Android' | 'computer',
  server: { standalone?: boolean; ears?: 'absent' | 'ready' } = {},
) => {
  mockIsApplePhone = device === 'iPhone';
  mockHasMouse = device === 'computer';
  global.server.on(API.getCapabilities, { ...capabilities, ...server });
  await readCapabilitiesAgain();
};
let browser: jest.ReplaceProperty<typeof Platform.OS>;
beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  browser = jest.replaceProperty(Platform, 'OS', 'web' as never);
});
afterEach(() => browser.restore());
afterAll(() => queryClient.clear());

it('names the microphone of the keyboard only where there is one', async () => {
  for (const [device, ends] of [
    ['iPhone', 'Riprovi tra poco. Intanto può usare il microfono della tastiera.'],
    ['computer', 'Riprovi tra poco.'],
  ] as const) {
    await on(device);
    expect(whyDeaf('stuck')).toBe(`Non riesco a sentirla. ${ends}`);
    expect(whyDeaf('broken')).toBe(`Il riconoscimento vocale del browser non risponde. ${ends}`);
  }
});

it('knows what an iPhone keeps from a page, and what would hear all the same', async () => {
  await on('iPhone');
  expect(whyDeaf('off')).toMatch(/dalla schermata Home il telefono non riconosce la voce\.$/);
  await on('iPhone', { ears: 'absent' });
  expect(whyDeaf('off')).toMatch(/Con l’ascolto privato, invece, la sento anche da lì\.$/);
  await on('Android', { ears: 'absent' });
  expect(whyDeaf('off')).toBe(whyDeaf('broken'));
});

it('knows who has to give the microphone', async () => {
  const texts = new Set<string>();
  const says = (why: Deafness) => texts.add(whyDeaf(why));
  await on('iPhone');
  says('refused');
  await on('iPhone', { standalone: true });
  says('refused');
  browser.restore();
  says('refused');
  expect([...texts]).toEqual([
    expect.stringMatching(/^Il browser non mi lascia usare il microfono/),
    expect.stringMatching(/^Qui non posso usare il microfono/),
  ]);
  await on('iPhone');
  says('refused');
  expect(texts.size).toBe(3);
});
