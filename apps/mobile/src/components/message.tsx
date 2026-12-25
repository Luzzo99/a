import type { Message, ToolActivity } from '@jarvis/types';
import * as Clipboard from 'expo-clipboard';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleSlash,
  Copy,
  Flag,
  Hourglass,
  Volume2,
  VolumeX,
  type LucideIcon,
} from '@/components/icons';
import { memo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useCapabilities, useStandalone } from '@/services/capabilities';
import { reportAnswer } from '@/services/reports';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { IconButton } from './button';
import { Markdown } from './markdown';
import { Sign } from './surface';
import { Text } from './text';

const STATUS: Record<Exclude<ToolActivity['status'], 'running'>, [LucideIcon, string]> = {
  completed: [Check, colors.success],
  failed: [CircleAlert, colors.warning],
  denied: [CircleSlash, colors.danger],
  awaiting_approval: [Hourglass, colors.warning],
};

function Activity({ activity }: { activity: ToolActivity }) {
  const { t } = useTranslation();
  const [Icon, color] = activity.status === 'running' ? [null, ''] : STATUS[activity.status];
  return (
    <View style={styles.activity} accessible>
      {Icon ? (
        <Sign icon={Icon} size={15} color={color} label={t(`activity.${activity.status}`)} />
      ) : (
        <ActivityIndicator
          size={15}
          color={colors.cyan}
          accessibilityLabel={t('activity.running')}
        />
      )}
      <Text variant="caption" tone="muted" style={styles.grow} numberOfLines={2}>
        {activity.summary || activity.title}
      </Text>
    </View>
  );
}

/** The tools used for an answer: all of them while it is being written, a summary afterwards. */
export function Activities({ items, live = false }: { items: ToolActivity[]; live?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  const shown = live || open;
  return (
    <View style={styles.activities}>
      {!live && (
        <Pressable
          accessibilityRole="button"
          aria-expanded={open}
          onPress={() => setOpen(!open)}
          style={styles.activity}
          hitSlop={8}
        >
          <Text variant="caption" tone="faint">
            {t('activity.used', { count: items.length })}
          </Text>
          <ChevronDown
            size={15}
            color={colors.faint}
            style={open ? { transform: [{ rotate: '180deg' }] } : undefined}
          />
        </Pressable>
      )}
      {shown && items.map((item) => <Activity key={item.callId} activity={item} />)}
    </View>
  );
}

export function UserBubble({ text, faded = false }: { text: string; faded?: boolean }) {
  const { t } = useTranslation();
  return (
    <View
      style={[styles.user, faded && styles.faded]}
      {...(Platform.OS === 'web'
        ? { role: 'article', 'aria-label': t('chat.you') }
        : { accessible: true, accessibilityLabel: `${t('chat.you')}: ${text}` })}
    >
      <Text selectable>{text}</Text>
    </View>
  );
}

export const MessageItem = memo(function MessageItem({ message }: { message: Message }) {
  const { t } = useTranslation();
  const speaking = useSpeech((state) => state.messageId === message.id);
  const serverVoice = useCapabilities()?.speech ?? false;
  // A report has to reach somebody.
  const canReport = !useStandalone();
  const { voice } = useSettings();
  if (message.role === 'user') return <UserBubble text={message.content} />;
  return (
    <View style={styles.assistant} role="article" aria-label="JARVIS">
      <Activities items={message.activities} />
      <Markdown text={message.content} />
      <View style={styles.tools}>
        <IconButton
          icon={Copy}
          size={17}
          color={colors.faint}
          label={t('common.copy')}
          onPress={() => {
            void Clipboard.setStringAsync(message.content);
            showToast(t('common.copied'));
          }}
          style={styles.tool}
        />
        <IconButton
          icon={speaking ? VolumeX : Volume2}
          size={18}
          color={speaking ? colors.cyan : colors.faint}
          label={t(speaking ? 'chat.stopListening' : 'chat.listen')}
          onPress={() =>
            speaking
              ? stopSpeaking()
              : void speak(message.id, message.content, { serverVoice, speed: voice.speed })
          }
          style={styles.tool}
        />
        {canReport && (
          <IconButton
            icon={Flag}
            size={16}
            color={colors.faint}
            label={t('report.action')}
            onPress={() => void reportAnswer('message', message.id)}
            style={styles.tool}
          />
        )}
        {message.source !== 'text' && (
          <Text variant="caption" tone="faint">
            {t(message.source === 'voice' ? 'chat.fromVoice' : 'chat.fromGoal')}
          </Text>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  user: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    paddingHorizontal: space.lg,
    paddingVertical: space.md - 1,
    borderRadius: radius.lg,
    borderBottomRightRadius: 6,
    backgroundColor: '#16305A',
  },
  faded: { opacity: 0.6 },
  assistant: { gap: space.sm },
  activities: { gap: 6 },
  activity: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 22 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -10 },
  tool: { width: 38, height: 34 },
});
