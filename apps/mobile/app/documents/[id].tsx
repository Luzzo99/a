import { API } from '@jarvis/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { MessageSquare, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Markdown } from '@/components/markdown';
import { Header, Screen, useBack } from '@/components/screen';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatDate, formatSize } from '@/i18n/format';
import { startConversation } from '@/services/conversations';
import { call, keyOf, useAction } from '@/services/query';
import { confirm, showError } from '@/stores/feedback';
import { colors, space } from '@/theme';

/** The text JARVIS reads in a document, one part at a time. */
export default function DocumentPage() {
  const { t } = useTranslation();
  const goBack = useBack();
  const { id } = useLocalSearchParams<{ id: string }>();
  const params = { id };
  const [starting, setStarting] = useState(false);
  const content = useInfiniteQuery({
    queryKey: keyOf(API.readDocument, { params, query: {} }),
    queryFn: ({ pageParam, signal }) =>
      call(API.readDocument, { params, query: { offset: pageParam } }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    // The reading of a file that has just been sent takes some seconds.
    refetchInterval: ({ state }) =>
      state.data?.pages[0]?.document.status === 'processing' ? 2_000 : false,
  });
  const document = content.data?.pages[0]?.document;
  const remove = useAction(API.deleteDocument, {
    refreshes: [API.listDocuments, API.searchDocuments],
    onSuccess: goBack,
  });
  const askRemove = async () => {
    const agreed = await confirm({
      title: t('documents.delete'),
      message: document?.name ?? '',
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params });
  };
  const ask = async () => {
    setStarting(true);
    try {
      await startConversation(t('documents.question', { name: document?.name ?? '' }), {
        agentId: 'documents',
      });
    } catch (error) {
      showError(error);
    } finally {
      setStarting(false);
    }
  };
  return (
    <Screen
      reading
      header={
        <Header
          title={document?.name}
          actions={
            <IconButton
              icon={Trash2}
              label={t('documents.delete')}
              color={colors.danger}
              onPress={() => void askRemove()}
            />
          }
        />
      }
      footer={
        document?.status === 'ready' && (
          <Button
            kind="primary"
            icon={MessageSquare}
            label={t('documents.summarize')}
            busy={starting}
            onPress={() => void ask()}
          />
        )
      }
    >
      <Loaded query={content}>
        {({ pages }) => (
          <View style={{ gap: space.lg }}>
            {document && (
              <Text variant="caption" tone="muted">
                {formatSize(document.size)} · {formatDate(document.createdAt)}
              </Text>
            )}
            {document && document.status !== 'ready' ? (
              <Text tone={document.status === 'failed' ? 'danger' : 'muted'}>
                {document.error ?? t(`documents.status.${document.status}`)}
              </Text>
            ) : document?.mimeType === 'text/markdown' ? (
              // A part can end in the middle of a table.
              <Markdown text={pages.map((page) => page.text).join('')} />
            ) : (
              pages.map((page, index) => (
                <Text key={index} selectable>
                  {page.text}
                </Text>
              ))
            )}
            {content.hasNextPage && (
              <Button
                small
                label={t('common.loadMore')}
                busy={content.isFetchingNextPage}
                onPress={() => void content.fetchNextPage()}
              />
            )}
          </View>
        )}
      </Loaded>
    </Screen>
  );
}
