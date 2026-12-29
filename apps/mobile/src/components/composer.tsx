import { MESSAGE_MAX_LENGTH } from '@jarvis/types';
import { ArrowUp, Mic, Plus, Square } from '@/components/icons';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  TextInput,
  View,
  type TextInputKeyPressEvent,
} from 'react-native';
import { useDictation } from '@/hooks/use-dictation';
import type { Draft } from '@/hooks/use-draft';
import { useGrowingField } from '@/hooks/use-growing-field';
import { useOnceWritten } from '@/hooks/use-once-written';
import { usePastedFiles } from '@/hooks/use-pasted-files';
import { useWriter } from '@/hooks/use-writer';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { useNeedsConsent } from '@/services/consent';
import { useManners } from '@/services/manners';
import { expectAnswer, stopSpeaking } from '@/services/speech';
import type { Outgoing } from '@/stores/chat';
import { colors, radius, typography } from '@/theme';
import { DraftFiles } from './attachments';
import { IconButton } from './button';
import { ConsentNotice } from './consent-notice';
import { MAX_SCALE } from './text';

/** Height of the box with one line of text. */
const LINE = 52;
/** What a page keeps above the keyboard under the caret: the rest of the box, and a little air. */
export const UNDER_TEXT = 44;

interface ComposerProps {
  placeholder: string;
  draft: Draft;
  onSend: (message: Outgoing) => void;
  /** Present when there is an answer that can be interrupted, being written or only read aloud. */
  onStop?: () => void;
  running?: boolean;
  autoFocus?: boolean;
}

/** Where the user writes or dictates, once the AI may read it. */
export function Composer(props: ComposerProps) {
  return useNeedsConsent() ? <ConsentNotice /> : <Box {...props} />;
}

function Box({
  placeholder,
  draft,
  onSend,
  onStop,
  running = false,
  autoFocus = false,
}: ComposerProps) {
  const { t } = useTranslation();
  const manners = useManners();
  const { images = false } = useCapabilities() ?? {};
  const { text, setText, files } = draft;
  const field = useGrowingField(text);
  const willWrite = useWriter(text);
  const touch = () => {
    stopSpeaking();
    willWrite();
  };
  const dictation = useDictation(setText);
  const recording = dictation.phase === 'recording';
  usePastedFiles(field, draft.add);
  const content = text.trim();
  const attachments = files.flatMap(({ attachment }) => attachment ?? []);
  const empty = !content && files.length === 0;
  const ready = !empty && attachments.length === files.length && !running;
  const send = useOnceWritten(dictation, () => {
    if (ready) onSend({ content, attachments });
  });
  const submit = () => {
    if (!ready) return;
    // It may leave later, and the voice wants to be prepared while something is pressed.
    if (dictation.phase !== 'idle') expectAnswer();
    send();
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
      <DraftFiles draft={draft} />
      <View style={styles.line}>
        <IconButton
          icon={Plus}
          label={t(images ? 'attachments.add' : 'attachments.addFile')}
          color={colors.muted}
          onPress={draft.attach}
          style={styles.button}
        />
        <TextInput
          ref={field}
          accessibilityLabel={placeholder}
          placeholder={
            recording
              ? t('voice.listening', manners)
              : dictation.phase === 'transcribing'
                ? t('chat.transcribing')
                : placeholder
          }
          placeholderTextColor={dictation.phase === 'idle' ? colors.faint : colors.cyan}
          selectionColor={colors.cyan}
          keyboardAppearance="dark"
          maxFontSizeMultiplier={MAX_SCALE}
          value={text}
          onChangeText={(value) => {
            dictation.stop();
            setText(value);
          }}
          onKeyPress={onKeyPress}
          // Who touches it wants to say something: JARVIS listens. Browsers know only the second.
          onPressIn={touch}
          onPointerDown={touch}
          multiline
          autoFocus={autoFocus}
          maxLength={MESSAGE_MAX_LENGTH}
          style={styles.input}
        />
        {dictation.available && (recording || (!text && !running)) && (
          <IconButton
            icon={recording ? Square : Mic}
            label={t(recording ? 'chat.dictateStop' : 'chat.dictate')}
            color={recording ? colors.danger : colors.muted}
            onPress={dictation.toggle}
            disabled={dictation.phase === 'transcribing'}
            style={styles.button}
          />
        )}
        {dictation.phase === 'transcribing' && <ActivityIndicator color={colors.cyan} />}
        {onStop && (running || empty) ? (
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
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    minHeight: LINE,
    paddingHorizontal: 6,
  },
  input: {
    ...typography.body,
    lineHeight: 22,
    flex: 1,
    minWidth: 0,
    minHeight: LINE,
    maxHeight: 150,
    paddingVertical: 15,
    color: colors.text,
    outlineWidth: 0,
  },
  button: { width: 42, height: 42, marginVertical: 5 },
  send: { backgroundColor: colors.cyan },
  sendOff: { backgroundColor: colors.raised },
});
