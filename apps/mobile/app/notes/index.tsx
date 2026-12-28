import { API, noteTitle, type Note } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { NotebookPen, Plus, Search, SearchX } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Divider, Row, Section } from '@/components/surface';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { usePages } from '@/services/query';
import { space } from '@/theme';

/** What follows the first line, which is the title. */
const restOf = (text: string) => text.trim().split('\n').slice(1).join(' ').replace(/\s+/g, ' ');

export default function Notes() {
  const { t } = useTranslation();
  const router = useRouter();
  const [words, setWords] = useState('');
  const search = useDeferredValue(words.trim());
  const notes = usePages(API.listNotes, { query: search ? { search } : {} });
  const open = (id: string) => router.push({ pathname: '/notes/[id]', params: { id } });
  return (
    <Screen
      header={
        <Header
          title={t('notes.title')}
          actions={
            <IconButton icon={Plus} label={t('notes.new')} onPress={() => open('new')} size={25} />
          }
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      <SearchField icon={Search} label={t('notes.search')} value={words} onChangeText={setWords} />
      <Loaded query={notes}>
        {() =>
          notes.items.length > 0 ? (
            <Rows items={notes.items} onOpen={open} />
          ) : search ? (
            <Empty icon={SearchX} title={t('notes.noResults')} />
          ) : (
            <Empty
              icon={NotebookPen}
              title={t('notes.empty')}
              text={t('notes.emptyText')}
              action={<Button kind="primary" label={t('notes.new')} onPress={() => open('new')} />}
            />
          )
        }
      </Loaded>
      {notes.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={notes.isFetchingNextPage}
          onPress={() => void notes.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

function Rows({ items, onOpen }: { items: Note[]; onOpen: (id: string) => void }) {
  return (
    <Section>
      {items.map(({ id, text, updatedAt }, index) => (
        <View key={id}>
          {index > 0 && <Divider />}
          <Row
            icon={NotebookPen}
            title={noteTitle(text)}
            subtitle={[formatAgo(updatedAt), restOf(text)].filter(Boolean).join(' · ')}
            onPress={() => onOpen(id)}
          />
        </View>
      ))}
    </Section>
  );
}
