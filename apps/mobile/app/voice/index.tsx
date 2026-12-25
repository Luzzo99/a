import { useKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Hand, Mic, MicOff, PhoneOff, Volume1, Volume2, type LucideIcon } from '@/components/icons';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApprovalCard } from '@/components/approval-card';
import { Button, tap } from '@/components/button';
import { ConsentNotice } from '@/components/consent-notice';
import { Nucleus, type NucleusMood } from '@/components/nucleus';
import { Header, useBack } from '@/components/screen';
import { Text } from '@/components/text';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { useNeedsConsent } from '@/services/consent';
import {
  callLevel,
  hangUp,
  interrupt,
  setMuted,
  startCall,
  toggleSpeaker,
  useCall,
  type CallStatus,
} from '@/services/voice/call';
import { canChooseSpeaker } from '@/services/voice/platform';
import { MAX_WIDTH, colors, space } from '@/theme';

const MOODS: Record<CallStatus, NucleusMood> = {
  idle: 'off',
  connecting: 'thinking',
  listening: 'listening',
  thinking: 'thinking',
  speaking: 'speaking',
  ended: 'off',
};
/** How big the nucleus stays when something waits for an answer, which on a small phone needs its room. */
const ASIDE = 0.4;
/** The remaining time is shown only when it is about to matter. */
const SHOW_REMAINING_BELOW = 5 * 60;

export default function Voice() {
  const { t } = useTranslation();
  const capabilities = useCapabilities();
  const needsConsent = useNeedsConsent();
  const goBack = useBack();
  if (!capabilities) return <View style={styles.page} />;
  if (needsConsent) {
    return (
      <View style={styles.page}>
        <Header back="close" />
        <View style={styles.unavailable}>
          <Nucleus size={220} mood="off" />
          <ConsentNotice />
        </View>
      </View>
    );
  }
  if (capabilities.voiceRealtime) return <Call />;
  return (
    <View style={styles.page}>
      <Header back="close" />
      <View style={styles.unavailable}>
        <Nucleus size={220} mood="off" />
        <Text variant="title" align="center">
          {t('voice.unavailable')}
        </Text>
        <Text tone="muted" align="center">
          {t(capabilities.standalone ? 'standalone.voice' : 'voice.unavailableText')}
        </Text>
        <Button label={t('common.close')} onPress={goBack} />
      </View>
    </View>
  );
}

function Call() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { conversationId } = useLocalSearchParams<{ conversationId?: string }>();
  const call = useCall();
  // What a goal asks, even one started by voice, is not in this page.
  useShownHere(({ data }) => data.conversationId === call.conversationId && !data.goalId);
  // Browsers may refuse, and then they complain that there is nothing to release.
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  useEffect(() => {
    void startCall(conversationId ?? null);
    return hangUp;
  }, [conversationId]);

  const ended = call.status === 'ended';
  const size = Math.min(window.width * 0.95, window.height * 0.5, 460);
  const asks = call.approvals.length > 0;
  const scale = useSharedValue(1);
  useEffect(() => scale.set(withTiming(asks ? ASIDE : 1, { duration: 400 })), [asks, scale]);
  const nucleus = useAnimatedStyle(() => {
    const spare = (size * (1 - scale.get())) / 2;
    return { marginTop: -spare, marginBottom: -spare, transform: [{ scale: scale.get() }] };
  });
  const minutes = Math.ceil((call.remainingSeconds ?? 0) / 60);
  const hint = ended
    ? (call.reason ?? t('voice.ended'))
    : call.muted
      ? t('voice.muted')
      : call.status === 'idle'
        ? t('voice.connecting')
        : t(`voice.${call.status}`);
  return (
    <View
      style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom + space.lg }]}
    >
      <View style={styles.stage}>
        <Animated.View style={nucleus}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('voice.interrupt')}
            disabled={call.status !== 'speaking'}
            onPress={() => {
              tap();
              interrupt();
            }}
          >
            <Nucleus size={size} mood={MOODS[call.status]} level={callLevel} />
          </Pressable>
        </Animated.View>
        <Text variant="callout" tone="cyan" align="center" aria-live="polite">
          {hint}
        </Text>
        {!ended &&
          call.remainingSeconds !== null &&
          call.remainingSeconds < SHOW_REMAINING_BELOW && (
            <Text variant="caption" tone="faint">
              {t('voice.remaining', { count: minutes })}
            </Text>
          )}
      </View>
      <ScrollView style={styles.words} contentContainerStyle={styles.wordsContent}>
        {call.approvals.map((approval) => (
          <ApprovalCard key={approval.id} approval={approval} />
        ))}
        {call.userText ? (
          <Text variant="callout" tone="muted" align="center">
            {call.userText}
          </Text>
        ) : null}
        {call.answer ? (
          <Text variant="body" align="center" style={styles.answer}>
            {call.answer}
          </Text>
        ) : null}
        {!ended && !call.userText && !call.answer && (
          <Text variant="caption" tone="faint" align="center">
            {t('voice.notHuman')}
          </Text>
        )}
      </ScrollView>
      {ended ? (
        <View style={styles.endActions}>
          <Button
            kind="primary"
            label={t('voice.again')}
            onPress={() => void startCall(call.conversationId)}
          />
          {call.conversationId && (
            <Button
              label={t('voice.openChat')}
              onPress={() =>
                router.replace({ pathname: '/chat/[id]', params: { id: call.conversationId! } })
              }
            />
          )}
          <Button kind="ghost" label={t('common.close')} onPress={() => router.back()} />
        </View>
      ) : (
        <View style={styles.controls}>
          <Control
            icon={call.muted ? MicOff : Mic}
            label={t(call.muted ? 'voice.unmute' : 'voice.mute')}
            active={call.muted}
            onPress={() => setMuted(!call.muted)}
          />
          {canChooseSpeaker && (
            <Control
              icon={call.speaker ? Volume2 : Volume1}
              label={t(call.speaker ? 'voice.speakerOff' : 'voice.speakerOn')}
              onPress={toggleSpeaker}
            />
          )}
          <Control
            icon={Hand}
            label={t('voice.interrupt')}
            disabled={call.status !== 'speaking'}
            onPress={interrupt}
          />
          <Control
            icon={PhoneOff}
            label={t('voice.hangUp')}
            danger
            onPress={() => {
              hangUp();
              router.back();
            }}
          />
        </View>
      )}
    </View>
  );
}

function Control({
  icon: Icon,
  label,
  onPress,
  active = false,
  danger = false,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.control,
        active && styles.controlOn,
        danger && styles.controlDanger,
        (pressed || disabled) && { opacity: disabled ? 0.35 : 0.7 },
      ]}
    >
      <Icon size={25} color={active ? colors.onAccent : danger ? '#FFFFFF' : colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  unavailable: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: space.xl,
    maxWidth: 480,
    alignSelf: 'center',
  },
  stage: { alignItems: 'center', gap: space.sm },
  words: { flex: 1 },
  wordsContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    padding: space.xl,
    gap: space.lg,
  },
  answer: { fontSize: 18, lineHeight: 27 },
  controls: { flexDirection: 'row', justifyContent: 'center', gap: space.lg },
  control: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.raised,
  },
  controlOn: { backgroundColor: colors.cyan },
  controlDanger: { backgroundColor: '#D63B50' },
  endActions: {
    gap: space.md,
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    paddingHorizontal: space.xl,
  },
});
