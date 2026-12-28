import { API, MemoryKindSchema, type Memory, type MemoryKind } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Brain, Pin, Plus, Search, SearchX } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useApi, usePages } from '@/services/query';
import { useSettings } from '@/services/settings';
import { colors, space } from '@/theme';

export default function Memories() {
  const { t } = useTranslation();
  const router = useRouter();
  const [kind, setKind] = useState<MemoryKind | null>(null);
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  const { memoryEnabled } = useSettings();
  const add = () => router.push({ pathname: '/memory/[id]', params: { id: 'new' } });
  return (
    <Screen
      header={
        <Header
          title={t('memory.title')}
          actions={<IconButton icon={Plus} label={t('memory.new')} onPress={add} size={25} />}
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      {!memoryEnabled && (
        <Text variant="callout" tone="warning">
          {t('memory.disabled')}
        </Text>
      )}
      <SearchField
        icon={Search}
        label={t('memory.search')}
        value={search}
        onChangeText={setSearch}
      />
      {words.length > 1 ? (
        <Results words={words} />
      ) : (
        <>
          <View style={styles.chips}>
            <Chip label={t('memory.all')} selected={!kind} onPress={() => setKind(null)} />
            {MemoryKindSchema.options.map((value) => (
              <Chip
                key={value}
                label={t(`memory.kinds.${value}`)}
                selected={kind === value}
                onPress={() => setKind(value)}
              />
            ))}
          </View>
          <List kind={kind} onAdd={add} />
        </>
      )}
    </Screen>
  );
}

function List({ kind, onAdd }: { kind: MemoryKind | null; onAdd: () => void }) {
  const { t } = useTranslation();
  const memories = usePages(API.listMemories, { query: kind ? { kind } : {} });
  return (
    <>
      <Loaded query={memories}>
        {() =>
          memories.items.length === 0 ? (
            <Empty
              icon={Brain}
              title={t('memory.empty')}
              text={t('memory.emptyText')}
              action={<Button label={t('memory.new')} onPress={onAdd} />}
            />
          ) : (
            <Rows items={memories.items} />
          )
        }
      </Loaded>
      {memories.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={memories.isFetchingNextPage}
          onPress={() => void memories.fetchNextPage()}
        />
      )}
    </>
  );
}

function Results({ words }: { words: string }) {
  const { t } = useTranslation();
  const results = useApi(API.searchMemories, { query: { q: words } });
  return (
    <Loaded query={results}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon={SearchX} title={t('memory.noResults')} />
        ) : (
          <Rows items={items.map((item) => item.memory)} />
        )
      }
    </Loaded>
  );
}

function Rows({ items }: { items: Memory[] }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Section>
      {items.map((memory, index) => (
        <View key={memory.id}>
          {index > 0 && <Divider />}
          <Row
            title={memory.content}
            subtitle={[
              t(`memory.kinds.${memory.kind}`),
              memory.corrections > 1 && t('memory.corrected', { count: memory.corrections }),
              formatAgo(memory.updatedAt),
            ]
              .filter(Boolean)
              .join(' · ')}
            lines={4}
            {...(memory.pinned ? { trailing: <Pin size={17} color={colors.cyan} /> } : {})}
            onPress={() => router.push({ pathname: '/memory/[id]', params: { id: memory.id } })}
          />
        </View>
      ))}
    </Section>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
