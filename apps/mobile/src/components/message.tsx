import type { Message } from '@jarvis/types';
import * as Clipboard from 'expo-clipboard';
import { Copy, Flag, Volume2, VolumeX } from '@/components/icons';
import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { useCapabilities, useStandalone } from '@/services/capabilities';
import { reportAnswer } from '@/services/reports';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { IconButton } from './button';
import { Markdown } from './markdown';
import { Steps } from './steps';
import { Text } from './text';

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
      <Steps items={message.activities} />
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
  tools: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -10 },
  tool: { width: 38, height: 34 },
});
