import { API } from '@jarvis/types';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AuditRows } from '@/components/audit';
import { Button } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { ClipboardList } from '@/components/icons';
import { Header, Screen } from '@/components/screen';
import { Chip, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { usePages } from '@/services/query';
import { space } from '@/theme';

const AREAS = [
  'auth',
  'tool',
  'approval',
  'integration',
  'computer',
  'permission',
  'security',
] as const;
type Area = (typeof AREAS)[number];

export default function Audit() {
  const { t } = useTranslation();
  const { area: first } = useLocalSearchParams<{ area?: Area }>();
  const [area, setArea] = useState<Area | null>(AREAS.find((value) => value === first) ?? null);
  const entries = usePages(API.listAudit, { query: area ? { area } : {} });
  return (
    <Screen header={<Header title={t('audit.title')} />} contentStyle={{ gap: space.lg }}>
      <Text tone="muted">{t('audit.text')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.chips}>
          <Chip label={t('memory.all')} selected={!area} onPress={() => setArea(null)} />
          {AREAS.map((value) => (
            <Chip
              key={value}
              label={t(`audit.areas.${value}`)}
              selected={area === value}
              onPress={() => setArea(value)}
            />
          ))}
        </View>
      </ScrollView>
      <Loaded query={entries}>
        {() =>
          entries.items.length === 0 ? (
            <Empty icon={ClipboardList} title={t('audit.empty')} />
          ) : (
            <Section>
              <AuditRows entries={entries.items} />
            </Section>
          )
        }
      </Loaded>
      {entries.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={entries.isFetchingNextPage}
          onPress={() => void entries.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ chips: { flexDirection: 'row', gap: space.sm } });
