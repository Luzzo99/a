import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as WebBrowser from 'expo-web-browser';
import { hrefOf, openLink } from '@/services/links';
import { PRIVATE_SCREENS } from '@/services/screens';
import { parseServerUrl } from '@/services/server';
import { useFeedback } from '@/stores/feedback';
import { settle } from './support';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

/** Every screen, named as the router names it: a folder with its own layout is one screen. */
function screens(folder = join(__dirname, '../app'), prefix = ''): string[] {
  const entries = readdirSync(folder, { withFileTypes: true });
  if (prefix && entries.some(({ name }) => name === '_layout.tsx')) return [prefix.slice(0, -1)];
  return entries.flatMap((entry) =>
    entry.isDirectory()
      ? screens(join(folder, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name.replace(/\.tsx$/, '')}`],
  );
}

it('every screen asks for an account, except those that cannot', () => {
  const open = ['(auth)', '+not-found', '_layout', 'reset-password', 'voice/index'];
  expect(screens().sort()).toEqual([...PRIVATE_SCREENS, ...open].sort());
});

describe('a notification', () => {
  it.each([
    [{ screen: 'approvals' }, '/approvals'],
    [{ screen: 'chat' }, '/chats'],
    [
      { screen: 'chat', conversationId: 'c' },
      { pathname: '/chat/[id]', params: { id: 'c' } },
    ],
    [
      { screen: 'goal', goalId: 'g' },
      { pathname: '/goals/[id]', params: { id: 'g' } },
    ],
    [{ screen: 'goal' }, '/activity'],
    [{ screen: 'automations' }, { pathname: '/activity', params: { view: 'automations' } }],
    [{ screen: 'agenda' }, { pathname: '/agenda', params: {} }],
    [
      { screen: 'agenda', day: '2026-05-31' },
      { pathname: '/agenda', params: { day: '2026-05-31' } },
    ],
    [{ screen: 'sessions' }, '/settings/security'],
    [
      { screen: 'automation', automationId: 'a' },
      { pathname: '/automations/[id]', params: { id: 'a' } },
    ],
    [
      { screen: 'automation', kind: 'briefing' },
      { pathname: '/automations/[id]', params: { id: 'new', kind: 'briefing' } },
    ],
    [
      { screen: 'integration', provider: 'google' },
      { pathname: '/settings/integrations/[provider]', params: { provider: 'google' } },
    ],
    [{ screen: 'integration' }, '/settings/integrations'],
    [
      { screen: 'memory', memoryId: 'm' },
      { pathname: '/memory/[id]', params: { id: 'm' } },
    ],
    [{ screen: 'memory' }, '/memory'],
    [{ screen: 'https://example.com' }, null],
    [{}, null],
  ])('%j opens the right page', (data, href) => {
    expect(hrefOf(data as Record<string, string>)).toEqual(href);
  });
});

describe('a link in an answer', () => {
  const dialog = () => useFeedback.getState().dialog;

  it('opens only after the user has seen where it leads', async () => {
    const opening = openLink('https://example.com/offerta?id=1');
    expect(dialog()).toMatchObject({
      kind: 'confirm',
      message: 'https://example.com/offerta?id=1',
    });
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
    (dialog() as { onConfirm: () => void }).onConfirm();
    await opening;
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://example.com/offerta?id=1');
  });

  it('does nothing when the user says no', async () => {
    const opening = openLink('https://example.com');
    dialog()?.onClose();
    await opening;
    expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'jarvis://settings', 'tel:112', 'boh'])(
    'is ignored when it is not a page: %s',
    async (href) => {
      await openLink(href);
      await settle();
      expect(dialog()).toBeNull();
      expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();
    },
  );
});

describe('the address of the server', () => {
  it.each([
    ['jarvis.example.com', 'https://jarvis.example.com'],
    ['https://jarvis.example.com/', 'https://jarvis.example.com'],
    ['https://jarvis.example.com:8443/v1', 'https://jarvis.example.com:8443'],
    ['192.168.1.20:3000', 'http://192.168.1.20:3000'],
    ['http://10.0.0.5:3000', 'http://10.0.0.5:3000'],
    ['172.20.1.1:3000', 'http://172.20.1.1:3000'],
    ['casa.local:3000', 'http://casa.local:3000'],
    ['localhost:3000', 'http://localhost:3000'],
    [' HTTPS://Jarvis.Example.com ', 'https://jarvis.example.com'],
  ])('%s', (typed, address) => {
    expect(parseServerUrl(typed)).toBe(address);
  });

  it.each([
    'http://jarvis.example.com',
    'http://8.8.8.8:3000',
    'http://172.40.1.1',
    '',
    'https://',
    'ftp://192.168.1.20',
    'due parole',
  ])('refuses "%s", where the password would travel in clear or nowhere', (typed) => {
    expect(parseServerUrl(typed)).toBeNull();
  });
});
