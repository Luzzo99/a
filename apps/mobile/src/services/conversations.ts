import { API, type Conversation } from '@jarvis/types';
import { router } from 'expo-router';
import { t } from '@/i18n';
import { choose, confirm, prompt, showError } from '@/stores/feedback';
import { send, type Outgoing } from '@/stores/chat';
import { call, refresh } from './query';
import { expectAnswer } from './speech';

/** Starts a conversation with a first message and shows it. */
export async function startConversation(
  message: string | Outgoing,
  { agentId = 'personal', projectId = null }: { agentId?: string; projectId?: string | null } = {},
): Promise<void> {
  expectAnswer();
  const conversation = await call(API.createConversation, { body: { agentId, projectId } });
  void send(
    conversation.id,
    typeof message === 'string' ? { content: message, attachments: [] } : message,
  );
  router.push({ pathname: '/chat/[id]', params: { id: conversation.id } });
}

/** Rename, archive and delete. `onDeleted` runs when the conversation no longer exists. */
export async function manageConversation(
  conversation: Conversation,
  onDeleted?: () => void,
): Promise<void> {
  const params = { id: conversation.id };
  const operation = await choose({
    title: conversation.title ?? t('chat.untitled'),
    choices: [
      { value: 'rename', label: t('chat.rename') },
      {
        value: 'archive',
        label: t(conversation.archived ? 'chat.unarchive' : 'chat.archive'),
      },
      { value: 'delete', label: t('chat.delete'), destructive: true },
    ],
  });
  try {
    if (operation === 'rename') {
      const title = await prompt({
        title: t('chat.renameTitle'),
        action: t('common.save'),
        initial: conversation.title ?? '',
      });
      if (!title) return;
      await call(API.updateConversation, { params, body: { title } });
    } else if (operation === 'archive') {
      const body = { archived: !conversation.archived };
      await call(API.updateConversation, { params, body });
    } else if (operation === 'delete') {
      const agreed = await confirm({
        title: t('chat.delete'),
        message: t('chat.deleteText'),
        action: t('common.delete'),
        destructive: true,
      });
      if (!agreed) return;
      await call(API.deleteConversation, { params });
      onDeleted?.();
    } else {
      return;
    }
    // The searches of a conversation go away with it.
    refresh(API.listConversations, API.getConversation, API.listSearches, API.getDashboard);
  } catch (error) {
    showError(error);
  }
}
