import { Eye, EyeOff } from '@/components/icons';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import {
  Platform,
  StyleSheet,
  Switch as NativeSwitch,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { useGrowingField } from '@/hooks/use-growing-field';
import { useWriter } from '@/hooks/use-writer';
import { useTranslation } from '@/i18n';
import { colors, radius, space, typography } from '@/theme';
import { Choice, IconButton, tap } from './button';
import { MAX_SCALE, Text, useLargeText, useTextScale } from './text';

/**
 * What a page keeps above the keyboard under the caret, from which it measures: the rest of the box and two
 * lines of advice.
 */
export const useUnderCaret = () => 88 * useTextScale();

export function Field({
  label,
  hint,
  error,
  secure = false,
  inputMode,
  exact = secure || inputMode === 'email' || inputMode === 'url',
  multiline = false,
  style,
  ref,
  next,
  ...props
}: TextInputProps & {
  label: string;
  hint?: string;
  error?: string | null;
  secure?: boolean;
  /**
   * Stays as it is typed. A password that is shown could otherwise be corrected, or sent by the browser to
   * who checks its spelling.
   */
  exact?: boolean;
  ref?: Ref<TextInputInstance>;
  /** The field that follows: the key of the keyboard goes there instead of closing it. */
  next?: RefObject<TextInputInstance | null>;
}) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const shown = useShownPassword(secure && visible);
  const input = useGrowingField(multiline ? props.value : undefined);
  const willWrite = useWriter(props.value);
  useImperativeHandle(ref, () => input.current as TextInputInstance, [input]);
  // When a password is shown or hidden, Chrome 153 takes the caret to the start as soon as it draws it.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !secure) return;
    const box = input.current as unknown as HTMLInputElement;
    if (document.activeElement !== box) return;
    box.getBoundingClientRect();
    box.setSelectionRange(box.selectionStart, box.selectionEnd);
  }, [input, secure, visible]);
  return (
    <View style={styles.field}>
      {/* The box already says its name to who does not see the screen. */}
      <Text variant="label" tone="muted" aria-hidden onPress={() => input.current?.focus()}>
        {label}
      </Text>
      <View style={[styles.box, focused && styles.focused, error ? styles.wrong : null]}>
        <TextInput
          ref={input}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.faint}
          selectionColor={colors.cyan}
          keyboardAppearance="dark"
          maxFontSizeMultiplier={MAX_SCALE}
          multiline={multiline}
          inputMode={inputMode}
          secureTextEntry={secure && !visible}
          {...(exact && { autoCapitalize: 'none', autoCorrect: false, spellCheck: false })}
          {...(shown && { keyboardType: 'visible-password' })}
          {...(next && {
            returnKeyType: 'next',
            submitBehavior: 'submit',
            onSubmitEditing: () => next.current?.focus(),
          })}
          {...props}
          onFocus={(event) => {
            setFocused(true);
            willWrite();
            props.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            props.onBlur?.(event);
          }}
          style={[styles.input, multiline && styles.multiline, style]}
        />
        {secure && (
          <IconButton
            icon={visible ? EyeOff : Eye}
            label={t(visible ? 'auth.hidePassword' : 'auth.showPassword')}
            onPress={() => setVisible(!visible)}
            color={colors.muted}
            size={20}
            keepsFocus
          />
        )}
      </View>
      {error || hint ? (
        <Text
          variant="caption"
          tone={error ? 'danger' : 'faint'}
          role={error ? 'alert' : undefined}
        >
          {error ?? hint}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Google's keyboard suggests, and learns, whatever is not said to be a password. Showing one, Android
 * forgets that it is: said in the same moment it can go lost.
 */
function useShownPassword(visible: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || !visible) return;
    const timer = setTimeout(() => setShown(true), 100);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [visible]);
  return visible && shown;
}

export function Switch({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <NativeSwitch
      accessibilityLabel={label}
      value={value}
      onValueChange={(next) => {
        tap();
        onChange(next);
      }}
      disabled={disabled}
      trackColor={{ false: colors.pressed, true: '#1C86B5' }}
      thumbColor={value ? '#D9F7FF' : '#8FA1BE'}
      ios_backgroundColor={colors.pressed}
      {...(Platform.OS === 'web' && { activeThumbColor: '#D9F7FF' })}
    />
  );
}

export function Toggle({
  title,
  text,
  value,
  onChange,
  disabled = false,
}: {
  title: string;
  text?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.toggle}>
      <View style={styles.grow}>
        <Text variant="callout" style={styles.toggleTitle}>
          {title}
        </Text>
        {text && (
          <Text variant="caption" tone="muted">
            {text}
          </Text>
        )}
      </View>
      <Switch label={title} value={value} onChange={onChange} disabled={disabled} />
    </View>
  );
}

/** Two to four alternatives, all visible. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string; badge?: number }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  const large = useLargeText();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={[styles.segments, large && styles.segmentsLarge]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Choice
            key={option.value}
            accessibilityRole="tab"
            aria-selected={selected}
            onPress={() => onChange(option.value)}
            style={[styles.segment, large && styles.segmentLarge, selected && styles.segmentOn]}
          >
            <Text
              variant="label"
              tone={selected ? 'cyan' : 'muted'}
              align="center"
              numberOfLines={large ? 2 : 1}
            >
              {option.label}
              {option.badge ? ` ${option.badge}` : ''}
            </Text>
          </Choice>
        );
      })}
    </View>
  );
}

/** A labelled group of controls that are not a text field. */
export function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View role="group" aria-label={label} style={styles.field}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  field: { gap: space.sm },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  focused: { borderColor: colors.cyan },
  wrong: { borderColor: colors.danger },
  input: {
    ...typography.body,
    lineHeight: undefined,
    flex: 1,
    minWidth: 0,
    color: colors.text,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    outlineWidth: 0,
  },
  multiline: { minHeight: 110, textAlignVertical: 'top', lineHeight: 23 },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    minHeight: 60,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  toggleTitle: { fontWeight: '500' },
  segments: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  segmentsLarge: { flexDirection: 'column', flexWrap: 'nowrap' },
  segment: {
    flexGrow: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    paddingHorizontal: 6,
  },
  segmentLarge: { flexGrow: 0, minHeight: 46, paddingVertical: space.xs },
  segmentOn: { backgroundColor: colors.pressed, boxShadow: `inset 0px -2px 0px ${colors.cyan}` },
});
