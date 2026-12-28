import type { Attachment, Correction, Message } from '@jarvis/types';
import { Copy, Flag, ThumbsDown, Volume2, VolumeX } from '@/components/icons';
import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { copyAnswer } from '@/services/answers';
import { useCapabilities, useStandalone } from '@/services/capabilities';
import { reportAnswer } from '@/services/reports';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { colors, radius, space } from '@/theme';
import { Attachments } from './attachments';
import { IconButton } from './button';
import { Markdown } from './markdown';
import { SaveAnswer } from './save-answer';
import { Sources } from './sources';
import { Steps } from './steps';
import { Text } from './text';

/** What the user has said, under what went with it. */
export function UserMessage({
  content,
  attachments,
  correction,
  faded = false,
}: {
  content: string;
  attachments: Attachment[];
  correction?: Correction | null;
  faded?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={[styles.user, faded && styles.faded]}>
      <Attachments items={attachments} />
      {correction && (
        <View style={styles.correction}>
          <ThumbsDown size={14} color={colors.muted} />
          <Text variant="caption" tone="muted">
            {t(`correction.said.${correction.reason}`)}
          </Text>
        </View>
      )}
      {content ? (
        <View
          style={styles.bubble}
          {...(Platform.OS === 'web'
            ? { role: 'article', 'aria-label': t('chat.you') }
            : { accessible: true, accessibilityLabel: `${t('chat.you')}: ${content}` })}
        >
          <Text selectable>{content}</Text>
        </View>
      ) : null}
    </View>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  onCorrect,
}: {
  message: Message;
  onCorrect?: (message: Message) => void;
}) {
  const { t } = useTranslation();
  const speaking = useSpeech((state) => state.messageId === message.id);
  const serverVoice = useCapabilities()?.speech ?? false;
  // A report has to reach somebody.
  const canReport = !useStandalone();
  const { voice } = useSettings();
  if (message.role === 'user') return <UserMessage {...message} />;
  return (
    <View style={styles.assistant} role="article" aria-label="JARVIS">
      <Steps items={message.activities} />
      <Markdown text={message.content} citations={message.citations} at={message.createdAt} />
      <Sources text={message.content} citations={message.citations} />
      <View style={styles.tools}>
        <IconButton
          icon={Copy}
          size={17}
          color={colors.faint}
          label={t('common.copy')}
          onPress={() => void copyAnswer(message.content)}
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
        <SaveAnswer kind="message" id={message.id} style={styles.tool} />
        {onCorrect && (
          <IconButton
            icon={ThumbsDown}
            size={17}
            color={colors.faint}
            label={t('correction.action')}
            onPress={() => onCorrect(message)}
            style={styles.tool}
          />
        )}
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
  user: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '86%', gap: space.sm },
  bubble: {
    maxWidth: '100%',
    paddingHorizontal: space.lg,
    paddingVertical: space.md - 1,
    borderRadius: radius.lg,
    borderBottomRightRadius: 6,
    backgroundColor: '#16305A',
  },
  correction: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  faded: { opacity: 0.6 },
  assistant: { gap: space.sm },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -10 },
  tool: { width: 38, height: 34 },
});
