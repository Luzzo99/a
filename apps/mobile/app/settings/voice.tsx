import {
  PersonalitySchema,
  VoiceNameSchema,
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
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { capitalized, formatNumber } from '@/i18n/format';
import { useCapabilities } from '@/services/capabilities';
import { isApplePhone } from '@/services/device';
import { useManners } from '@/services/manners';
import { saveSettings, useSettings } from '@/services/settings';
import { speak, stopSpeaking, useCanSpeak, useSpeech } from '@/services/speech';
import { chooseDeviceVoice, useDeviceVoice, voicesFor } from '@/services/voice/device-voice';
import { choose, prompt } from '@/stores/feedback';
import { colors, space } from '@/theme';

const SPEEDS = ['0.75', '1', '1.25', '1.5'] as const;
const LONGEST_ADDRESS = 40;

export default function VoiceSettings() {
  const { t } = useTranslation();
  const { voice } = useSettings();
  const { speech = false, voiceRealtime = false } = useCapabilities() ?? {};
  const canSpeak = useCanSpeak();
  const save = (change: Partial<UserSettings['voice']>) => void saveSettings({ voice: change });
  const speed = SPEEDS.find((value) => Number(value) === voice.speed) ?? '1';
  return (
    <Screen header={<Header title={t('voiceSettings.title')} />}>
      <Character />
      {canSpeak ? (
        <Section>
          <Toggle
            title={t('voiceSettings.speakReplies')}
            text={t('voiceSettings.speakRepliesText')}
            value={voice.speakReplies}
            onChange={(speakReplies) => save({ speakReplies })}
          />
        </Section>
      ) : (
        <Text variant="callout" tone="muted">
          {t('voiceSettings.noVoice')}
        </Text>
      )}
      {(speech || voiceRealtime) && (
        <Section title={t('voiceSettings.voice')} text={t('voiceSettings.voiceText')}>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('voiceSettings.voice')}>
            {VoiceNameSchema.options.map((name, index) => (
              <View key={name}>
                {index > 0 && <Divider />}
                <Row
                  title={capitalized(name)}
                  checked={name === voice.voice}
                  control={speech ? <Listen name={capitalized(name)} voice={name} /> : null}
                  onPress={() => save({ voice: name })}
                />
              </View>
            ))}
          </View>
        </Section>
      )}
      {!speech && canSpeak && <OfDevice />}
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
    </Screen>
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

/** The voice of the phone or of the browser, where the server has none. */
function OfDevice() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en-US' : 'it-IT';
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
    <Section title={t('voiceSettings.voice')} text={t('voiceSettings.voiceText')}>
      <Row
        title={t('voiceSettings.device')}
        subtitle={voices.length > 0 ? name : t('voiceSettings.noVoices')}
        control={<Listen name={name} />}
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
    </Section>
  );
}

/** Lets a voice be heard: one of the server, or the one of the device. */
function Listen({ name, voice }: { name: string; voice?: VoiceName }) {
  const { t } = useTranslation();
  const manners = useManners();
  const id = `voice-${voice ?? 'device'}`;
  const playing = useSpeech((state) => state.messageId === id && !state.refused);
  const listen = () => {
    if (playing) stopSpeaking();
    else
      speak(
        id,
        t('voiceSettings.sample', manners),
        voice ? { serverVoice: true, voice } : { serverVoice: false },
      );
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
