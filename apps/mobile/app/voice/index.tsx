import { useKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Hand, Mic, MicOff, PhoneOff, Volume1, Volume2, type LucideIcon } from '@/components/icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApprovalCard } from '@/components/approval-card';
import { Backdrop } from '@/components/backdrop';
import { Button, tap } from '@/components/button';
import { ConsentNotice } from '@/components/consent-notice';
import { Reading, StateLine } from '@/components/instruments';
import { Nucleus, type NucleusMood } from '@/components/nucleus';
import { Header, useBack } from '@/components/screen';
import { Text, useLargeText } from '@/components/text';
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
import { MAX_WIDTH, colors, radius, space } from '@/theme';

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
/** The grid behind the pages where nobody is speaking. */
const BACKDROP = 560;

/** How long the conversation has been going on, as `2:07`. */
function useDuration(running: boolean): string {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1_000)), 1_000);
    return () => {
      clearInterval(timer);
      setSeconds(0);
    };
  }, [running]);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function Voice() {
  const { t } = useTranslation();
  const capabilities = useCapabilities();
  const needsConsent = useNeedsConsent();
  const goBack = useBack();
  if (!capabilities) return <View style={styles.page} />;
  if (needsConsent) {
    return (
      <View style={styles.page}>
        <Backdrop height={BACKDROP} />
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
      <Backdrop height={BACKDROP} />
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
  const large = useLargeText();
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
  const running = !ended && call.status !== 'idle' && call.status !== 'connecting';
  const duration = useDuration(running);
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
    : asks
      ? t('home.state.asking', { count: call.approvals.length })
      : call.muted
        ? t('voice.muted')
        : call.status === 'idle'
          ? t('voice.connecting')
          : t(`voice.${call.status}`);
  const mood = asks ? 'asking' : MOODS[call.status];
  return (
    <View
      style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom + space.lg }]}
    >
      <Backdrop height={insets.top + size * 1.5} />
      <View style={[styles.stage, { width: Math.min(window.width - 2 * space.lg, MAX_WIDTH) }]}>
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
            <Nucleus size={size} mood={mood} level={callLevel} opens />
          </Pressable>
        </Animated.View>
        {running && !large && (
          <>
            <Reading
              place="topLeft"
              label={t('voice.microphone')}
              value={t(call.muted ? 'voice.off' : 'voice.on')}
            />
            <Reading place="topRight" label={t('voice.duration')} value={duration} />
          </>
        )}
        <StateLine mood={mood} text={hint} />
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
  stage: { alignItems: 'center', alignSelf: 'center', gap: space.sm, marginTop: space.sm },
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
    width: 64,
    height: 60,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.raised,
  },
  controlOn: { backgroundColor: colors.cyan },
  controlDanger: { backgroundColor: '#D63B50', borderColor: colors.danger },
  endActions: {
    gap: space.md,
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    paddingHorizontal: space.xl,
  },
});
