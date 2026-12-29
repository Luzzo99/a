import { MESSAGE_MAX_LENGTH } from '@jarvis/types';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextInputKeyPressEvent } from 'react-native';
import { ArrowUp, Mic, MicOff, Square } from '@/components/icons';
import { useGrowingField } from '@/hooks/use-growing-field';
import { useWriter } from '@/hooks/use-writer';
import { useTranslation } from '@/i18n';
import { useSpeech } from '@/services/speech';
import { endingWithName, withoutEcho } from '@/services/voice/hearing';
import { beat } from '@/services/voice/level';
import { mute } from '@/services/voice/listening';
import { hush, listen, saidLately } from '@/services/voice/talk';
import { colors, radius, typography } from '@/theme';
import { IconButton } from '../button';
import { MAX_SCALE } from '../text';

/** Nothing more for this long: the name of JARVIS was really the last word. */
const LAST_WORD_MS = 1_200;
/** By then the keyboard has finished writing in the field one has left. */
const SETTLED_MS = 800;
/** Who types adds one letter at a time, who speaks whole words. */
const SOME_LETTERS = 3;
const LINE = 52;

export interface TalkFieldHandle {
  /** Opens the keyboard, if it happens while the user presses something. */
  focus: () => void;
  put: (text: string) => void;
}

/**
 * Where one talks to JARVIS with the microphone of the keyboard, or writes. What was said leaves with the
 * button, with Enter, or when it ends with the name of JARVIS.
 *
 * The fields are two, one over the other, used in turn: the only way a page has to tell a keyboard that
 * its dictation is over is to go to another field. And to empty one while the keyboard is still writing in
 * it would make it write in the wrong place.
 */
export function TalkField({
  ref,
  autoFocus,
  stop,
  hears,
  onHear,
  onSay,
  onChange,
}: {
  ref: Ref<TalkFieldHandle>;
  autoFocus: boolean;
  /** Present while something is going on that can be stopped. */
  stop: { label: string; onPress: () => void } | undefined;
  /** The user is being heard, or will be when it is their turn. */
  hears: boolean;
  /** Turns that on or off, where it is possible. */
  onHear: (() => void) | undefined;
  /** Tells whether the words have left: if they have not, they come back. */
  onSay: (words: string) => Promise<boolean>;
  onChange: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [texts, setTexts] = useState<readonly [string, string]>(['', '']);
  const first = useGrowingField(texts[0]);
  const second = useGrowingField(texts[1]);
  const [front, setFront] = useState<0 | 1>(0);
  /** Letters that came one by one. */
  const letters = useRef(0);
  /** JARVIS was speaking while something was being written: the microphone may have heard him too. */
  const together = useRef(false);
  /** Whoever keeps Shift pressed wants a new line, and not to send. */
  const newLine = useRef(false);
  /** Empties the field that has been left. */
  const emptying = useRef<ReturnType<typeof setTimeout>>(undefined);
  const text = texts[front];
  const willWrite = useWriter(text);
  const fields = [first, second] as const;

  const write = (which: 0 | 1, value: string) =>
    setTexts(([one, two]) => (which === 0 ? [value, two] : [one, value]));
  const put = (value: string) => {
    write(front, value);
    onChange(value);
  };
  useImperativeHandle(ref, () => ({ focus: () => fields[front].current?.focus(), put }));

  /** What the user has said, without what the microphone has heard from JARVIS. */
  const wordsOf = (value: string) =>
    together.current && letters.current <= SOME_LETTERS ? withoutEcho(value, saidLately()) : value;

  const submit = async (value: string) => {
    const words = wordsOf(value).trim();
    if (!words) return;
    const other = front === 0 ? 1 : 0;
    if (fields[front].current?.isFocused()) fields[other].current?.focus();
    setFront(other);
    onChange('');
    letters.current = 0;
    together.current = false;
    // Two sentences may follow each other closely: the field of the first one is needed again.
    clearTimeout(emptying.current);
    write(other, '');
    emptying.current = setTimeout(() => write(front, ''), SETTLED_MS);
    if (await onSay(words)) return;
    write(other, words);
    onChange(words);
  };

  const change = (which: 0 | 1, value: string) => {
    // The last words of what has already left.
    if (which !== front) return;
    if (!value) letters.current = 0;
    else if (value.length === text.length + 1 && value.startsWith(text)) letters.current += 1;
    together.current = !!value && (together.current || !!useSpeech.getState().words);
    put(value);
    beat();
    listen(value);
    // A new line can be dictated too, and some keyboards say nothing of the key.
    if (/\S\s*\n$/.test(value) && !newLine.current) void submit(value);
    newLine.current = false;
  };
  const onKeyPress = (event: TextInputKeyPressEvent) => {
    if (Platform.OS !== 'web') return;
    const { key, shiftKey, isComposing } = event.nativeEvent as unknown as KeyboardEvent;
    if (key !== 'Enter' || isComposing) return;
    newLine.current = shiftKey;
    if (shiftKey) return;
    event.preventDefault();
    void submit(text);
  };

  const submitCalled = useEffectEvent(() => {
    const words = letters.current <= SOME_LETTERS ? endingWithName(wordsOf(text)) : null;
    if (words) void submit(words);
  });
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(submitCalled, LAST_WORD_MS);
    return () => clearTimeout(timer);
  }, [text]);

  /** Who touches the field while JARVIS speaks or listens is about to use the keyboard. */
  const touch = () => {
    hush();
    mute();
    willWrite();
  };
  const ready = !!text.trim();
  return (
    <View style={styles.box}>
      <View style={styles.fields}>
        {([0, 1] as const).map((which) => {
          const shown = which === front;
          return (
            <TextInput
              key={which}
              ref={fields[which]}
              accessibilityLabel={t('talk.field')}
              aria-hidden={!shown}
              tabIndex={shown ? 0 : -1}
              placeholder={t('talk.field')}
              placeholderTextColor={colors.faint}
              selectionColor={colors.cyan}
              keyboardAppearance="dark"
              maxFontSizeMultiplier={MAX_SCALE}
              value={texts[which]}
              onChangeText={(value) => change(which, value)}
              onKeyPress={onKeyPress}
              // Browsers know only the second.
              onPressIn={touch}
              onPointerDown={touch}
              multiline
              submitBehavior="submit"
              onSubmitEditing={() => void submit(text)}
              enterKeyHint="send"
              autoFocus={autoFocus && which === 0}
              maxLength={MESSAGE_MAX_LENGTH}
              style={[styles.input, !shown && styles.behind]}
            />
          );
        })}
      </View>
      {stop && !ready ? (
        <IconButton
          icon={Square}
          size={16}
          label={stop.label}
          color={colors.onAccent}
          keepsFocus
          onPress={stop.onPress}
          style={[styles.button, styles.send]}
        />
      ) : onHear && !ready ? (
        <IconButton
          icon={hears ? MicOff : Mic}
          label={t(hears ? 'voice.mute' : 'voice.unmute')}
          color={hears ? colors.text : colors.onAccent}
          onPress={onHear}
          style={[styles.button, hears ? styles.sendOff : styles.send]}
        />
      ) : (
        <IconButton
          icon={ArrowUp}
          label={t('chat.send')}
          color={ready ? colors.onAccent : colors.faint}
          disabled={!ready}
          keepsFocus
          onPress={() => void submit(text)}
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
    minHeight: LINE,
    paddingLeft: 14,
    paddingRight: 6,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  fields: { flex: 1, minWidth: 0 },
  input: {
    ...typography.body,
    lineHeight: 22,
    minHeight: LINE,
    maxHeight: 150,
    paddingVertical: 15,
    color: colors.text,
    outlineWidth: 0,
  },
  behind: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    maxHeight: LINE,
    opacity: 0,
    pointerEvents: 'none',
  },
  button: { width: 42, height: 42, marginVertical: 5 },
  send: { backgroundColor: colors.cyan },
  sendOff: { backgroundColor: colors.raised },
});
