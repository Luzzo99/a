import { API, type Conversation } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Archive, MessageSquarePlus, MessagesSquare, Search, SearchX } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { View } from 'react-native';
import { AgentIcon } from '@/components/agent-icon';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { manageConversation } from '@/services/conversations';
import { useApi, usePages } from '@/services/query';
import { colors, space } from '@/theme';

export default function Chats() {
  const { t } = useTranslation();
  const router = useRouter();
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  return (
    <Screen
      tabs
      header={
        <Header
          back="none"
          title={t(archived ? 'chat.archived' : 'chat.title')}
          actions={
            <>
              <IconButton
                icon={Archive}
                label={t('chat.archived')}
                color={archived ? colors.cyan : colors.text}
                onPress={() => setArchived(!archived)}
              />
              <IconButton
                icon={MessageSquarePlus}
                label={t('chat.new')}
                onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new' } })}
              />
            </>
          }
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      <SearchField
        icon={Search}
        label={t('chat.searchPlaceholder')}
        value={search}
        onChangeText={setSearch}
      />
      {words.length > 1 ? <Results words={words} /> : <List archived={archived} />}
    </Screen>
  );
}

function List({ archived }: { archived: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const conversations = usePages(API.listConversations, { query: { archived } });
  const open = (item: Conversation) =>
    router.push({ pathname: '/chat/[id]', params: { id: item.id } });
  return (
    <Loaded query={conversations}>
      {() =>
        conversations.items.length === 0 ? (
          <Empty
            icon={MessagesSquare}
            title={t(archived ? 'chat.noArchived' : 'chat.empty')}
            action={
              !archived && (
                <Button
                  kind="primary"
                  label={t('chat.new')}
                  onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new' } })}
                />
              )
            }
          />
        ) : (
          <>
            <Section>
              {conversations.items.map((item, index) => (
                <View key={item.id}>
                  {index > 0 && <Divider />}
                  <Row
                    leading={<AgentIcon agentId={item.agentId} />}
                    title={item.title ?? t('chat.untitled')}
                    subtitle={item.lastMessagePreview}
                    lines={1}
                    trailing={
                      <Text variant="caption" tone="faint">
                        {formatAgo(item.lastMessageAt ?? item.createdAt)}
                      </Text>
                    }
                    onPress={() => open(item)}
                    onLongPress={() => void manageConversation(item)}
                  />
                </View>
              ))}
            </Section>
            {conversations.hasNextPage && (
              <Button
                small
                label={t('common.loadMore')}
                busy={conversations.isFetchingNextPage}
                onPress={() => void conversations.fetchNextPage()}
              />
            )}
          </>
        )
      }
    </Loaded>
  );
}

function Results({ words }: { words: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const results = useApi(API.searchMessages, { query: { q: words } });
  return (
    <Loaded query={results}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon={SearchX} title={t('chat.noResults')} />
        ) : (
          <Section>
            {items.map((item, index) => (
              <View key={item.messageId}>
                {index > 0 && <Divider />}
                <Row
                  title={item.conversationTitle ?? t('chat.untitled')}
                  subtitle={item.snippet}
                  lines={3}
                  trailing={
                    <Text variant="caption" tone="faint">
                      {formatAgo(item.createdAt)}
                    </Text>
                  }
                  onPress={() =>
                    router.push({ pathname: '/chat/[id]', params: { id: item.conversationId } })
                  }
                />
              </View>
            ))}
          </Section>
        )
      }
    </Loaded>
  );
}
