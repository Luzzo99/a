import { API, type Suggestion } from '@jarvis/types';
import { router } from 'expo-router';
import { t } from '@/i18n';
import { confirm, showToast } from '@/stores/feedback';
import { startConversation } from './conversations';
import { hrefOf } from './links';
import { call, refresh } from './query';

/** A server newer than the app could propose a page that is not here. */
export const canFollow = ({ action }: Suggestion): boolean =>
  action.type !== 'open' || hrefOf(action.data) !== null;

/** Does what a suggestion offers. */
export async function followSuggestion({ key, action }: Suggestion): Promise<void> {
  switch (action.type) {
    case 'open': {
      const href = hrefOf(action.data);
      if (href) router.push(href);
      return;
    }
    case 'ask':
      await startConversation(action.text, action);
      // What has been taken up is not proposed again at once.
      await call(API.dismissSuggestion, { body: { key } }).catch(() => undefined);
      refresh(API.listSuggestions);
      return;
    case 'rule': {
      const { tool, toolTitle, rule, label } = action;
      const agreed = await confirm({
        title: toolTitle,
        message: t(`suggestions.rules.${rule}`),
        action: label,
      });
      if (!agreed) return;
      await call(API.setToolRule, { params: { name: tool }, body: { rule } });
      refresh(API.listTools, API.listSuggestions);
      showToast(t('suggestions.ruled'), {
        tone: 'success',
        onPress: () => router.push('/settings/tools'),
      });
    }
  }
}
