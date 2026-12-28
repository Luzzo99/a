import { API, type Search } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Globe, Search as SearchIcon, SearchX, Trash2 } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useAction, usePages } from '@/services/query';
import { useSettings } from '@/services/settings';
import { confirm } from '@/stores/feedback';
import { colors, space } from '@/theme';

/** What JARVIS has looked for on the web. */
export default function Searches() {
  const { t } = useTranslation();
  const router = useRouter();
  const { memoryEnabled } = useSettings();
  const [words, setWords] = useState('');
  const search = useDeferredValue(words.trim());
  const searches = usePages(API.listSearches, { query: search ? { search } : {} });
  const clear = useAction(API.clearSearches, { refreshes: [API.listSearches] });
  const askClear = async () => {
    const agreed = await confirm({
      title: t('searches.deleteAll'),
      message: t('searches.deleteAllText'),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) clear.mutate({});
  };
  const isEmpty = !search && searches.items.length === 0;
  return (
    <Screen
      header={
        <Header
          title={t('searches.title')}
          actions={
            !isEmpty && (
              <IconButton
                icon={Trash2}
                label={t('searches.deleteAll')}
                color={colors.danger}
                disabled={clear.isPending}
                onPress={() => void askClear()}
              />
            )
          }
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      {!isEmpty && (
        <SearchField
          icon={SearchIcon}
          label={t('searches.search')}
          value={words}
          onChangeText={setWords}
        />
      )}
      {!memoryEnabled && (
        <Text variant="callout" tone="muted">
          {t('searches.memoryOff')}
        </Text>
      )}
      <Loaded query={searches}>
        {() =>
          searches.items.length > 0 ? (
            <Rows
              items={searches.items}
              onOpen={(id) => router.push({ pathname: '/searches/[id]', params: { id } })}
            />
          ) : search ? (
            <Empty icon={SearchX} title={t('searches.noResults')} />
          ) : (
            <Empty icon={Globe} title={t('searches.empty')} text={t('searches.emptyText')} />
          )
        }
      </Loaded>
      {searches.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={searches.isFetchingNextPage}
          onPress={() => void searches.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

function Rows({ items, onOpen }: { items: Search[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <Section>
      {items.map(({ id, query, sources, createdAt }, index) => (
        <View key={id}>
          {index > 0 && <Divider />}
          <Row
            icon={Globe}
            title={query}
            subtitle={`${formatAgo(createdAt)} · ${t('searches.pages', { count: sources.length })}`}
            onPress={() => onOpen(id)}
          />
        </View>
      ))}
    </Section>
  );
}
