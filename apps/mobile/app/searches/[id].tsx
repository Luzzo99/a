import { NO_CITATIONS, API } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Globe, MessageSquare, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { Button, IconButton } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Markdown } from '@/components/markdown';
import { Header, Screen, useBack } from '@/components/screen';
import { Sources } from '@/components/sources';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatDate, formatTime } from '@/i18n/format';
import { startConversation } from '@/services/conversations';
import { useAction, useApi } from '@/services/query';
import { confirm, showError } from '@/stores/feedback';
import { colors } from '@/theme';

/** What was found on the web, as it was then. */
export default function SearchPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const goBack = useBack();
  const { id } = useLocalSearchParams<{ id: string }>();
  const params = { id };
  const search = useApi(API.getSearch, { params });
  const query = search.data?.query ?? '';
  const [starting, setStarting] = useState(false);
  const remove = useAction(API.deleteSearch, { refreshes: [API.listSearches], onSuccess: goBack });
  const askRemove = async () => {
    const agreed = await confirm({
      title: t('searches.delete'),
      message: query,
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params });
  };
  const again = async () => {
    setStarting(true);
    try {
      await startConversation(t('searches.againRequest', { query }), { agentId: 'research' });
    } catch (error) {
      showError(error);
    } finally {
      setStarting(false);
    }
  };
  return (
    <Screen
      header={
        <Header
          title={t('searches.title')}
          actions={
            <IconButton
              icon={Trash2}
              label={t('searches.delete')}
              color={colors.danger}
              onPress={() => void askRemove()}
            />
          }
        />
      }
      footer={
        search.data && (
          <Button
            kind="primary"
            icon={Globe}
            label={t('searches.again')}
            busy={starting}
            onPress={() => void again()}
          />
        )
      }
    >
      <Loaded query={search}>
        {({ answer, sources, conversationId, createdAt }) => (
          <>
            <Text variant="title" selectable>
              {query}
            </Text>
            <Text variant="caption" tone="muted">
              {formatDate(createdAt)}, {formatTime(createdAt)}
            </Text>
            {answer ? (
              <Markdown text={answer} at={createdAt} />
            ) : (
              <Text tone="muted">{t('searches.noAnswer')}</Text>
            )}
            <Sources text={answer} citations={{ ...NO_CITATIONS, sources }} />
            {conversationId && (
              <Button
                icon={MessageSquare}
                label={t('searches.openChat')}
                onPress={() =>
                  router.push({ pathname: '/chat/[id]', params: { id: conversationId } })
                }
              />
            )}
          </>
        )}
      </Loaded>
    </Screen>
  );
}
