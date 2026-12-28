import { API, type AuditEntry } from '@jarvis/types';
import { Bot, ClipboardList, Server, UserRound, type LucideIcon } from '@/components/icons';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import type { Dictionary } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useApi, usePages } from '@/services/query';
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
const ICONS: Record<AuditEntry['actor'], LucideIcon> = {
  user: UserRound,
  agent: Bot,
  system: Server,
};

export default function Audit() {
  const { t } = useTranslation();
  const [area, setArea] = useState<(typeof AREAS)[number] | null>(null);
  const entries = usePages(API.listAudit, { query: area ? { area } : {} });
  const tools = useApi(API.listTools).data?.items ?? [];

  const titleOf = ({ action }: AuditEntry): string => {
    const [first, name = ''] = action.split('.');
    if (first === 'tool') return tools.find((tool) => tool.name === name)?.title ?? name;
    const key = action.replace('.', '_') as keyof Dictionary['audit']['actions'];
    // An action of a newer server keeps its technical name.
    return t(`audit.actions.${key}`, { defaultValue: action });
  };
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
              {entries.items.map((entry, index) => (
                <View key={entry.id}>
                  {index > 0 && <Divider />}
                  <Row
                    icon={ICONS[entry.actor]}
                    title={titleOf(entry)}
                    lines={3}
                    subtitle={[
                      t(`audit.actors.${entry.actor}`),
                      entry.outcome === 'success' ? '' : t(`audit.outcomes.${entry.outcome}`),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    tone={entry.outcome === 'success' ? 'text' : 'danger'}
                    trailing={
                      <Text variant="caption" tone="faint">
                        {formatAgo(entry.createdAt)}
                      </Text>
                    }
                  />
                </View>
              ))}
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
