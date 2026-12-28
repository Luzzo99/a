import { router } from 'expo-router';
import { prepareVoice } from '../speech';

/**
 * Opens the page where one talks with JARVIS, about nothing yet or going on with a conversation. To be
 * called while the user presses something: from then on a browser lets his voice be heard.
 */
export function openVoice(conversationId?: string): void {
  prepareVoice();
  router.push({ pathname: '/voice', params: conversationId ? { conversationId } : {} });
}
