import { readingVoice } from '@jarvis/shared';
import {
  OPENAI_VOICES,
  OTHER_VOICES,
  OWN_VOICES,
  PersonalitySchema,
  type Personality,
  type UserSettings,
  type VoiceName,
} from '@jarvis/types';
import type { Voice } from 'expo-speech';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/button';
import { Labelled, Segmented, Toggle } from '@/components/form';
import { ChevronRight, Play, Square } from '@/components/icons';
import { OwnModel } from '@/components/own-model';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation, voiceLanguage } from '@/i18n';
import { capitalized, formatNumber } from '@/i18n/format';
import { useCapabilities } from '@/services/capabilities';
import { isApplePhone } from '@/services/device';
import { useManners } from '@/services/manners';
import { saveSettings, useSettings } from '@/services/settings';
import { hasVoice } from '@/services/sound';
import { speak, stopSpeaking, useCanSpeak, useSpeech } from '@/services/speech';
import { chooseDeviceVoice, useDeviceVoice, voicesFor } from '@/services/voice/device-voice';
import { useCanHear } from '@/services/voice/ears';
import { choose, prompt } from '@/stores/feedback';
import { colors, space } from '@/theme';

const SPEEDS = ['0.75', '1', '1.25', '1.5'] as const;
const LONGEST_ADDRESS = 40;

export default function VoiceSettings() {
  const { t } = useTranslation();
  const { voice } = useSettings();
  const { voiceRealtime = false, naturalVoice = null, ears = null } = useCapabilities() ?? {};
  const canSpeak = useCanSpeak();
  const canHear = useCanHear();
  const save = (change: Partial<UserSettings['voice']>) => void saveSettings({ voice: change });
  const speed = SPEEDS.find((value) => Number(value) === voice.speed) ?? '1';
  return (
    <Screen header={<Header title={t('voiceSettings.title')} />}>
      {/* The others come to its place: who has waited for them is looking there. */}
      {naturalVoice === 'absent' && <OwnModel model="voice" />}
      {ears === 'absent' && <OwnModel model="ears" />}
      <Voices onChoose={(name) => save({ voice: name })} />
      {(canSpeak || voiceRealtime) && (
        <Labelled label={t('voiceSettings.speed')}>
          <Segmented
            label={t('voiceSettings.speed')}
            value={speed}
            onChange={(value) => save({ speed: Number(value) })}
            options={SPEEDS.map((value) => ({ value, label: `${formatNumber(Number(value))}×` }))}
          />
        </Labelled>
      )}
      {canSpeak ? (
        <Section>
          <Toggle
            title={t('voiceSettings.speakReplies')}
            text={t('voiceSettings.speakRepliesText')}
            value={voice.speakReplies}
            onChange={(speakReplies) => save({ speakReplies })}
          />
          <Divider />
          <Toggle
            title={t('voiceSettings.speakNotices')}
            text={t('voiceSettings.speakNoticesText')}
            value={voice.speakReplies && voice.speakNotices}
            onChange={(speakNotices) => save({ speakNotices })}
            disabled={!voice.speakReplies}
          />
        </Section>
      ) : (
        <Text variant="callout" tone="muted">
          {t('voiceSettings.noVoice')}
        </Text>
      )}
      <Character />
      {canHear && ears !== 'ready' && !voiceRealtime && (
        <Section title={t('voiceSettings.ears')} text={t('voiceSettings.earsText')} plain>
          {null}
        </Section>
      )}
      {ears === 'ready' && <OwnModel model="ears" />}
      {naturalVoice === 'ready' && <OwnModel model="voice" />}
    </Screen>
  );
}

/** Those that JARVIS can speak with, here. */
function Voices({ onChoose }: { onChoose: (name: VoiceName) => void }) {
  const { t } = useTranslation();
  const chosen = useSettings().voice.voice;
  const capabilities = useCapabilities();
  if (!capabilities) return null;
  const { speech, voiceRealtime, naturalVoice } = capabilities;
  const hasNatural = naturalVoice === 'ready';
  const hasOpenAi = speech || voiceRealtime;
  if (!hasNatural && !hasOpenAi) {
    return hasVoice() ? (
      <Section title={t('voiceSettings.voice')} text={t('voiceSettings.voiceText')}>
        <OfDevice title={t('voiceSettings.device')} />
      </Section>
    ) : null;
  }

  const isOfOpenAi = (OPENAI_VOICES as readonly VoiceName[]).includes(chosen);
  // What was chosen may not be here: then it is told who speaks in its place.
  const current: VoiceName =
    hasOpenAi && isOfOpenAi ? chosen : (readingVoice(chosen, capabilities) ?? 'device');
  const items: { name: VoiceName; title: string; subtitle?: string; heard: boolean }[] = [
    ...(hasNatural
      ? [
          ...OWN_VOICES.map((name) => ({ name, title: t(`voiceSettings.natural.own.${name}`) })),
          ...OTHER_VOICES.map((name, index) => ({
            name,
            title: t('voiceSettings.natural.number', { number: index + 1 }),
          })),
        ].map((voice) => ({
          ...voice,
          subtitle: t(`voiceSettings.natural.names.${voice.name}`),
          heard: true,
        }))
      : []),
    ...(hasOpenAi
      ? OPENAI_VOICES.map((name) => ({
          name,
          title: capitalized(name),
          ...(hasNatural && { subtitle: 'OpenAI' }),
          heard: speech,
        }))
      : []),
    ...(hasVoice()
      ? [{ name: 'device' as const, title: t('voiceSettings.device'), heard: true }]
      : []),
  ];
  return (
    <Section title={t('voiceSettings.voice')} text={t('voiceSettings.voiceText')}>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('voiceSettings.voice')}>
        {items.map(({ name, title, subtitle, heard }, index) => (
          <View key={name}>
            {index > 0 && <Divider />}
            <Row
              title={title}
              subtitle={subtitle}
              checked={name === current}
              control={heard ? <Listen name={title} voice={name} /> : null}
              onPress={() => onChoose(name)}
            />
          </View>
        ))}
      </View>
      {current === 'device' && (
        <>
          <Divider />
          <OfDevice title={t('voiceSettings.which')} />
        </>
      )}
    </Section>
  );
}

/** How JARVIS behaves, in writing too. */
function Character() {
  const { t, i18n } = useTranslation();
  const { personality } = useSettings();
  const { name } = useManners();
  const save = (change: Partial<Personality>) => void saveSettings({ personality: change });
  const changeAddress = async () => {
    const address = await prompt({
      title: t('voiceSettings.address'),
      message: t('voiceSettings.addressText'),
      placeholder: t('voiceSettings.addressField'),
      action: t('common.save'),
      initial: personality.address && name,
      optional: true,
    });
    if (address !== null) save({ address: address.trim().slice(0, LONGEST_ADDRESS) });
  };
  return (
    <Section title={t('voiceSettings.style')}>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('voiceSettings.style')}>
        {PersonalitySchema.shape.style.options.map((style) => (
          <View key={style}>
            <Row
              title={t(`voiceSettings.styles.${style}`)}
              subtitle={t(`voiceSettings.stylesText.${style}`)}
              checked={style === personality.style}
              onPress={() => save({ style })}
            />
            <Divider />
          </View>
        ))}
      </View>
      {i18n.language === 'it' && (
        <>
          <Toggle
            title={t('voiceSettings.formal')}
            text={t('voiceSettings.formalText')}
            value={personality.formal}
            onChange={(formal) => save({ formal })}
          />
          <Divider />
        </>
      )}
      <Row
        title={t('voiceSettings.address')}
        subtitle={
          personality.address ? capitalized(name) : t('voiceSettings.addressEmpty', { name })
        }
        onPress={() => void changeAddress()}
      />
    </Section>
  );
}

/** The voice of the phone or of the browser: they have more than one. */
function OfDevice({ title }: { title: string }) {
  const { t, i18n } = useTranslation();
  const language = voiceLanguage(i18n.language);
  const chosen = useDeviceVoice((state) => state.chosen[language]);
  const suited = useDeviceVoice((state) => state.suited[language]?.name);
  const [voices, setVoices] = useState<Voice[]>([]);
  useEffect(() => {
    void voicesFor(language).then(setVoices, () => undefined);
  }, [language]);
  const automatic = t('voiceSettings.automatic');
  const name = voices.find(({ identifier }) => identifier === chosen)?.name ?? automatic;
  const change = async () => {
    const id = await choose({
      title: t('voiceSettings.device'),
      selected: chosen ?? '',
      choices: [
        { value: '', label: automatic, description: suited ?? t('voiceSettings.automaticText') },
        ...voices.map(({ identifier, name: label }) => ({ value: identifier, label })),
      ],
    });
    if (id !== null) void chooseDeviceVoice(language, id || null);
  };
  return (
    <>
      <Row
        title={title}
        subtitle={voices.length > 0 ? name : t('voiceSettings.noVoices')}
        control={<Listen name={name} voice="device" />}
        {...(voices.length > 0 && {
          trailing: <ChevronRight size={18} color={colors.faint} />,
          onPress: () => void change(),
        })}
      />
      {isApplePhone() && (
        <>
          <Divider />
          <Text variant="caption" tone="muted" style={styles.better}>
            {t('voiceSettings.better')}
          </Text>
        </>
      )}
    </>
  );
}

/** Lets a voice be heard. */
function Listen({ name, voice }: { name: string; voice: VoiceName }) {
  const { t } = useTranslation();
  const manners = useManners();
  const id = `voice-${voice}`;
  const playing = useSpeech((state) => state.messageId === id && !state.refused);
  const listen = () => {
    if (playing) stopSpeaking();
    else {
      speak(id, t('voiceSettings.sample', manners), { voice: voice === 'device' ? null : voice });
    }
  };
  return (
    <IconButton
      icon={playing ? Square : Play}
      label={t('voiceSettings.listen', { name })}
      color={colors.cyan}
      size={20}
      onPress={listen}
    />
  );
}

const styles = StyleSheet.create({ better: { padding: space.lg } });
