import { MESSAGE_MAX_LENGTH } from '@jarvis/types';
import { ArrowUp, Mic, Square } from '@/components/icons';
import { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  TextInput,
  View,
  type TextInputKeyPressEvent,
} from 'react-native';
import { useDictation } from '@/hooks/use-dictation';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { useNeedsConsent } from '@/services/consent';
import { colors, radius, space, typography } from '@/theme';
import { IconButton } from './button';
import { ConsentNotice } from './consent-notice';
import { MAX_SCALE } from './text';

/** Height of the box with one line of text. */
const LINE = 52;
/** What a page keeps above the keyboard under the caret: the rest of the box, and a little air. */
export const UNDER_TEXT = 44;

interface ComposerProps {
  placeholder: string;
  onSend: (text: string) => void;
  /** Present when there is an answer that can be interrupted. */
  onStop?: () => void;
  running?: boolean;
  text: string;
  onChangeText: (text: string) => void;
  autoFocus?: boolean;
}

/** Where the user writes or dictates, once the AI may read it. */
export function Composer(props: ComposerProps) {
  return useNeedsConsent() ? <ConsentNotice /> : <Box {...props} />;
}

function Box({
  placeholder,
  onSend,
  onStop,
  running = false,
  text,
  onChangeText,
  autoFocus = false,
}: ComposerProps) {
  const { t } = useTranslation();
  const [height, setHeight] = useState(0);
  const speech = useCapabilities()?.speech ?? false;
  const dictation = useDictation((words) =>
    onChangeText(text ? `${text.trimEnd()} ${words}` : words),
  );
  const ready = text.trim().length > 0 && !running;
  const submit = () => {
    if (ready) onSend(text.trim());
  };
  // With a real keyboard, Enter sends and Shift+Enter starts a new line.
  const onKeyPress = (event: TextInputKeyPressEvent) => {
    if (Platform.OS !== 'web') return;
    const { key, shiftKey } = event.nativeEvent as unknown as KeyboardEvent;
    if (key !== 'Enter' || shiftKey) return;
    event.preventDefault();
    submit();
  };
  return (
    <View style={styles.box}>
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={
          dictation.phase === 'recording'
            ? t('voice.listening')
            : dictation.phase === 'transcribing'
              ? t('chat.transcribing')
              : placeholder
        }
        placeholderTextColor={dictation.phase === 'idle' ? colors.faint : colors.cyan}
        selectionColor={colors.cyan}
        keyboardAppearance="dark"
        maxFontSizeMultiplier={MAX_SCALE}
        value={text}
        onChangeText={onChangeText}
        onKeyPress={onKeyPress}
        multiline
        autoFocus={autoFocus}
        maxLength={MESSAGE_MAX_LENGTH}
        onContentSizeChange={({ nativeEvent }) => setHeight(nativeEvent.contentSize.height)}
        style={[
          styles.input,
          Platform.OS === 'web' && { height: text ? Math.min(150, Math.max(LINE, height)) : LINE },
        ]}
      />
      {speech && !text && !running && (
        <IconButton
          icon={dictation.phase === 'recording' ? Square : Mic}
          label={t(dictation.phase === 'recording' ? 'chat.dictateStop' : 'chat.dictate')}
          color={dictation.phase === 'recording' ? colors.danger : colors.muted}
          onPress={dictation.toggle}
          disabled={dictation.phase === 'transcribing'}
          style={styles.button}
        />
      )}
      {dictation.phase === 'transcribing' && <ActivityIndicator color={colors.cyan} />}
      {running && onStop ? (
        <IconButton
          icon={Square}
          size={16}
          label={t('chat.stop')}
          color={colors.onAccent}
          onPress={onStop}
          style={[styles.button, styles.send]}
        />
      ) : (
        <IconButton
          icon={ArrowUp}
          label={t('chat.send')}
          color={ready ? colors.onAccent : colors.faint}
          disabled={!ready}
          onPress={submit}
          style={[styles.button, ready ? styles.send : styles.sendOff]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    minHeight: LINE + 2,
    paddingLeft: space.lg,
    paddingRight: 6,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  input: {
    ...typography.body,
    lineHeight: 22,
    flex: 1,
    minWidth: 0,
    maxHeight: 150,
    paddingVertical: 15,
    color: colors.text,
    outlineWidth: 0,
  },
  button: { width: 42, height: 42, marginVertical: 5 },
  send: { backgroundColor: colors.cyan },
  sendOff: { backgroundColor: colors.raised },
});
