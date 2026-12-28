import { API, type AuditEntry } from '@jarvis/types';
import { View } from 'react-native';
import { Bot, Server, UserRound, type LucideIcon } from '@/components/icons';
import { useTranslation, type Dictionary } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useApi } from '@/services/query';
import { Divider, Row } from './surface';
import { Text } from './text';

const ICONS: Record<AuditEntry['actor'], LucideIcon> = {
  user: UserRound,
  agent: Bot,
  system: Server,
};

/** What was done in the account and by whom, a line for each thing. */
export function AuditRows({ entries }: { entries: AuditEntry[] }) {
  const { t } = useTranslation();
  const tools = useApi(API.listTools).data?.items ?? [];
  const titleOf = ({ action }: AuditEntry): string => {
    const [area, name = ''] = action.split('.');
    if (area === 'tool') return tools.find((tool) => tool.name === name)?.title ?? name;
    const key = action.replace('.', '_') as keyof Dictionary['audit']['actions'];
    // An action of a newer server keeps its technical name.
    return t(`audit.actions.${key}`, { defaultValue: action });
  };
  return entries.map((entry, index) => (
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
  ));
}
