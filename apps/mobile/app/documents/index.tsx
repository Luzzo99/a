import { API } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { FileText, FileUp, Search, SearchX } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { DocumentRows, useUpload } from '@/components/documents';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Divider, Row, Section } from '@/components/surface';
import { useTranslation } from '@/i18n';
import { useApi, usePages } from '@/services/query';
import { colors, space } from '@/theme';

export default function Documents() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  const { busy, upload } = useUpload(null);
  return (
    <Screen
      header={
        <Header
          title={t('documents.title')}
          actions={
            busy ? (
              <ActivityIndicator color={colors.cyan} style={{ marginRight: space.md }} />
            ) : (
              <IconButton icon={FileUp} label={t('documents.upload')} onPress={upload} />
            )
          }
        />
      }
      contentStyle={{ gap: space.lg }}
    >
      <SearchField
        icon={Search}
        label={t('documents.search')}
        value={search}
        onChangeText={setSearch}
      />
      {words.length > 1 ? <Results words={words} /> : <List busy={busy} onUpload={upload} />}
    </Screen>
  );
}

function List({ busy, onUpload }: { busy: boolean; onUpload: () => void }) {
  const { t } = useTranslation();
  const documents = usePages(API.listDocuments, { query: {} });
  return (
    <>
      <Loaded query={documents}>
        {() =>
          documents.items.length === 0 ? (
            <Empty
              icon={FileText}
              title={t('documents.empty')}
              text={t('documents.emptyText')}
              action={
                <Button
                  kind="primary"
                  label={t('documents.upload')}
                  busy={busy}
                  onPress={onUpload}
                />
              }
            />
          ) : (
            <DocumentRows items={documents.items} />
          )
        }
      </Loaded>
      {documents.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={documents.isFetchingNextPage}
          onPress={() => void documents.fetchNextPage()}
        />
      )}
    </>
  );
}

function Results({ words }: { words: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const results = useApi(API.searchDocuments, { query: { q: words } });
  return (
    <Loaded query={results}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon={SearchX} title={t('documents.noResults')} />
        ) : (
          <Section>
            {items.map((item, index) => (
              <View key={`${item.documentId}-${item.position}`}>
                {index > 0 && <Divider />}
                <Row
                  title={item.documentName}
                  subtitle={item.snippet}
                  lines={5}
                  onPress={() =>
                    router.push({ pathname: '/documents/[id]', params: { id: item.documentId } })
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
