import type { Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { t } from '@/i18n';
import { confirm } from '@/stores/feedback';

/** The screen a notification is about. */
export function hrefOf(data: Record<string, string>): Href | null {
  switch (data.screen) {
    case 'agenda':
      return { pathname: '/agenda', params: data.day ? { day: data.day } : {} };
    case 'approvals':
      return '/approvals';
    case 'chat':
      return data.conversationId
        ? { pathname: '/chat/[id]', params: { id: data.conversationId } }
        : '/chats';
    case 'computers':
      return data.taskId
        ? { pathname: '/computers/tasks/[id]', params: { id: data.taskId } }
        : '/computers';
    case 'goal':
      return data.goalId ? { pathname: '/goals/[id]', params: { id: data.goalId } } : '/activity';
    case 'automation':
      return data.automationId
        ? { pathname: '/automations/[id]', params: { id: data.automationId } }
        : { pathname: '/automations/[id]', params: { id: 'new', kind: data.kind ?? '' } };
    case 'automations':
      return { pathname: '/activity', params: { view: 'automations' } };
    case 'integration':
      return data.provider
        ? { pathname: '/settings/integrations/[provider]', params: { provider: data.provider } }
        : '/settings/integrations';
    case 'memory':
      return data.memoryId
        ? { pathname: '/memory/[id]', params: { id: data.memoryId } }
        : '/memory';
    case 'password':
      return '/settings/password';
    case 'security':
    case 'sessions':
      return '/settings/security';
    case 'voice':
      return '/settings/voice';
    default:
      return null;
  }
}

/**
 * Opens an address found in an answer. The user always sees where it leads: a text written by
 * somebody else could have suggested it to the model, or the model could have made it up.
 */
export async function openLink(href: string, { doubtful = false } = {}): Promise<void> {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const address = href.length > 400 ? `${href.slice(0, 400)}…` : href;
  const agreed = await confirm({
    title: t('chat.openLink'),
    message: doubtful ? `${address}\n\n${t('sources.doubtfulLink')}` : address,
    action: t('common.open'),
  });
  if (agreed) await WebBrowser.openBrowserAsync(href);
}
