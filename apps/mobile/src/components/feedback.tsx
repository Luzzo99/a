import { CloudOff, type LucideIcon } from '@/components/icons';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  AccessibilityInfo,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeInUp, FadeOutUp, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@/i18n';
import { describeError } from '@/services/errors';
import { closeToast, useFeedback, type DialogRequest, type Toast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { Button, Choice } from './button';
import { Field } from './form';
import { Divider } from './surface';
import { Text, useLargeText } from './text';

export function Loading() {
  const { t } = useTranslation();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.cyan} accessibilityLabel={t('common.loading')} />
    </View>
  );
}

export function Empty({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <View style={styles.center}>
      <Icon size={30} color={colors.faint} strokeWidth={1.5} />
      <Text variant="heading" align="center">
        {title}
      </Text>
      {text && (
        <Text variant="callout" tone="muted" align="center" style={styles.emptyText}>
          {text}
        </Text>
      )}
      {action}
    </View>
  );
}

interface Loadable {
  isPending: boolean;
  error: unknown;
  refetch: () => unknown;
  data?: unknown;
}

/** Shows the content of a request, or why it is not there. Old data stays visible. */
export function Loaded<Q extends Loadable>({
  query,
  children,
}: {
  query: Q;
  children: (data: NonNullable<Q['data']>) => ReactNode;
}) {
  const { t } = useTranslation();
  if (query.data != null) return children(query.data);
  if (query.isPending) return <Loading />;
  return (
    <Empty
      icon={CloudOff}
      title={describeError(query.error)}
      action={<Button small label={t('common.retry')} onPress={() => void query.refetch()} />}
    />
  );
}

/** Long enough to be read. */
const toastTime = (text: string): number => Math.max(4_000, text.length * 60);

export function ToastHost() {
  const toasts = useFeedback((state) => state.toasts);
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.toastArea, { top: insets.top + space.sm }]}>
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </View>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  useEffect(() => {
    const { id, text, until, isSaid } = toast;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isHere = true;
    const leave = () => {
      if (isHere) timer = setTimeout(() => closeToast(id), toastTime(text));
    };
    if (!isSaid) AccessibilityInfo.announceForAccessibility(text);
    if (until) void until.then(leave);
    else leave();
    return () => {
      isHere = false;
      clearTimeout(timer);
    };
  }, [toast]);
  return (
    <Animated.View
      entering={FadeInUp.duration(220)}
      exiting={FadeOutUp.duration(160)}
      layout={LinearTransition.duration(160)}
    >
      <Pressable
        // Browsers have an alert read as soon as it appears.
        role={toast.isSaid ? 'button' : 'alert'}
        onPress={() => {
          closeToast(toast.id);
          toast.onPress?.();
        }}
        style={[styles.toast, toast.tone === 'error' && styles.toastError]}
      >
        <Text variant="callout" tone={toast.tone === 'success' ? 'success' : 'text'}>
          {toast.text}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function DialogHost() {
  const dialog = useFeedback((state) => state.dialog);
  if (!dialog) return null;
  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={dialog.onClose}
      statusBarTranslucent
      aria-label={dialog.title}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.scrim}>
        {/* Not a button: nobody should get here with the keyboard or a screen reader. */}
        <View
          style={StyleSheet.absoluteFill}
          importantForAccessibility="no"
          onStartShouldSetResponder={() => true}
          onResponderRelease={dialog.onClose}
        />
        <Animated.View
          entering={FadeIn.duration(160)}
          style={styles.dialog}
          // In browsers the whole window has this role already.
          {...(Platform.OS === 'web' ? null : { role: 'dialog', 'aria-modal': true })}
        >
          <Text variant="title">{dialog.title}</Text>
          {dialog.message && (
            <ScrollView style={styles.message}>
              <Text variant="callout" tone="muted">
                {dialog.message}
              </Text>
            </ScrollView>
          )}
          <DialogBody dialog={dialog} />
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function DialogBody({ dialog }: { dialog: DialogRequest }) {
  const { t } = useTranslation();
  const large = useLargeText();
  const action = large ? null : styles.action;
  const [text, setText] = useState(dialog.kind === 'prompt' ? dialog.initial : '');
  if (dialog.kind === 'choose') {
    return (
      <ScrollView style={styles.choices}>
        {dialog.choices.map((choice, index) => {
          const selected = choice.value === dialog.selected;
          const content = (
            <>
              <Text
                variant="body"
                tone={choice.destructive ? 'danger' : selected ? 'cyan' : 'text'}
              >
                {choice.label}
              </Text>
              {choice.description && (
                <Text variant="caption" tone="muted">
                  {choice.description}
                </Text>
              )}
            </>
          );
          const props = {
            onPress: () => dialog.onChoose(choice.value as never),
            style: ({ pressed }: { pressed: boolean }) => [
              styles.choice,
              pressed && styles.choicePressed,
            ],
          };
          return (
            <View key={index}>
              {index > 0 && <Divider />}
              {/* Without a current value they are not choices but things to do. */}
              {dialog.selected === undefined ? (
                <Pressable accessibilityRole="button" {...props}>
                  {content}
                </Pressable>
              ) : (
                <Choice accessibilityRole="radio" aria-checked={selected} {...props}>
                  {content}
                </Choice>
              )}
            </View>
          );
        })}
      </ScrollView>
    );
  }
  // The spaces of a password are part of it.
  const written = dialog.kind === 'prompt' && dialog.secure ? text : text.trim();
  const incomplete = dialog.kind === 'prompt' && !dialog.optional && !written;
  const submit =
    dialog.kind === 'confirm' ? dialog.onConfirm : () => !incomplete && dialog.onSubmit(written);
  return (
    <>
      {dialog.kind === 'prompt' && (
        <Field
          label={dialog.placeholder || dialog.title}
          value={text}
          onChangeText={setText}
          secure={dialog.secure}
          inputMode={dialog.inputMode}
          {...(dialog.oneTimeCode && { exact: true, autoComplete: 'one-time-code' })}
          autoFocus
          onSubmitEditing={submit}
        />
      )}
      <View style={[styles.actions, large && styles.actionsLarge]}>
        <Button label={t('common.cancel')} onPress={dialog.onClose} style={action} />
        <Button
          label={dialog.action}
          kind={dialog.kind === 'confirm' && dialog.destructive ? 'danger' : 'primary'}
          disabled={incomplete}
          onPress={submit}
          style={action}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  center: {
    flexGrow: 1,
    minHeight: 180,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xl,
  },
  emptyText: { maxWidth: 340 },
  toastArea: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    alignItems: 'center',
    gap: space.sm,
    zIndex: 100,
    pointerEvents: 'box-none',
  },
  toast: {
    maxWidth: 480,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.pressed,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    boxShadow: '0px 10px 30px rgba(0, 0, 0, 0.45)',
  },
  toastError: { borderColor: colors.danger },
  scrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.lg,
    backgroundColor: colors.scrim,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '84%',
    gap: space.lg,
    padding: space.xl,
    borderRadius: radius.xl,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  message: { flexGrow: 0, maxHeight: 260 },
  choices: { flexGrow: 0, marginHorizontal: -space.sm },
  choice: {
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    gap: 2,
  },
  choicePressed: { backgroundColor: colors.pressed },
  actions: { flexDirection: 'row', gap: space.md },
  // The main one on top, as the windows of the phone do.
  actionsLarge: { flexDirection: 'column-reverse' },
  action: { flex: 1 },
});
