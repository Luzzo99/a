import { API, intentOf, type ToolActivity } from '@jarvis/types';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleSlash,
  Hourglass,
  type LucideIcon,
} from '@/components/icons';
import { useTranslation } from '@/i18n';
import { useApi } from '@/services/query';
import { colors, space } from '@/theme';
import { AgentIcon } from './agent-icon';
import { Sign } from './surface';
import { Text } from './text';

const STATUS: Record<Exclude<ToolActivity['status'], 'running'>, [LucideIcon, string]> = {
  completed: [Check, colors.success],
  failed: [CircleAlert, colors.warning],
  denied: [CircleSlash, colors.danger],
  awaiting_approval: [Hourglass, colors.warning],
};

function Status({ status }: { status: ToolActivity['status'] }) {
  const { t } = useTranslation();
  if (status === 'running') {
    return (
      <ActivityIndicator size={15} color={colors.cyan} accessibilityLabel={t('activity.running')} />
    );
  }
  const [icon, color] = STATUS[status];
  return <Sign icon={icon} size={15} color={color} label={t(`activity.${status}`)} />;
}

function Step({ step }: { step: ToolActivity }) {
  return (
    <View style={styles.step} accessible>
      <Status status={step.status} />
      <Text variant="caption" tone="muted" style={styles.grow} numberOfLines={2}>
        {step.summary || step.title}
      </Text>
    </View>
  );
}

/** Another agent at work on a part of the answer. While it works only its last step matters. */
function Colleague({
  step,
  agentId,
  own,
  live,
}: {
  step: ToolActivity;
  agentId: string;
  own: ToolActivity[];
  live: boolean;
}) {
  const shown = !live ? own : step.status === 'running' ? own.slice(-1) : [];
  return (
    <View style={styles.colleague}>
      <AgentIcon agentId={agentId} size={26} />
      <View style={styles.work}>
        <View style={styles.step} accessible>
          <Text variant="caption" style={styles.grow} numberOfLines={3}>
            {step.summary || step.title}
          </Text>
          <Status status={step.status} />
        </View>
        {shown.map((item) => (
          <Step key={item.callId} step={item} />
        ))}
      </View>
    </View>
  );
}

/** What JARVIS did for an answer: every step while it is being written, a summary afterwards. */
export function Steps({ items, live = false }: { items: ToolActivity[]; live?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const asked = items.filter(({ kind, agentId }) => kind === 'delegate' && agentId);
  const agents = useApi(API.listAgents, {}, { enabled: asked.length > 0 });
  if (items.length === 0) return null;

  // The steps of another agent carry the name of the request they belong to.
  const ownOf = ({ callId }: ToolActivity) =>
    items.filter((item) => item.callId.startsWith(`${callId}/`));
  const inside = new Set(asked.flatMap(ownOf));
  const intent = intentOf(items);
  const names = new Set(
    asked.map(({ agentId }) => agents.data?.items.find(({ id }) => id === agentId)?.name),
  );
  const words = [
    intent && t(`activity.intent.${intent}`),
    ...names,
    !live && (items.length > 1 || !intent) && t('activity.steps', { count: items.length }),
  ];
  const summary = words.filter(Boolean).join(' · ');
  return (
    <View style={styles.steps}>
      {live ? (
        <Text variant="tag" tone="cyan">
          {summary}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          aria-expanded={open}
          onPress={() => setOpen(!open)}
          style={styles.step}
          hitSlop={8}
        >
          <Text variant="caption" tone="faint" style={styles.summary}>
            {summary}
          </Text>
          <ChevronDown
            size={15}
            color={colors.faint}
            style={open ? { transform: [{ rotate: '180deg' }] } : undefined}
          />
        </Pressable>
      )}
      {(live || open) &&
        items
          .filter((item) => !inside.has(item))
          .map((item) =>
            item.kind === 'delegate' && item.agentId ? (
              <Colleague
                key={item.callId}
                step={item}
                agentId={item.agentId}
                own={ownOf(item)}
                live={live}
              />
            ) : (
              <Step key={item.callId} step={item} />
            ),
          )}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  steps: { gap: 6 },
  summary: { flexShrink: 1 },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 },
  colleague: { flexDirection: 'row', gap: space.sm, paddingVertical: 2 },
  work: { flex: 1, minWidth: 0, gap: space.xs, paddingTop: 2 },
});
