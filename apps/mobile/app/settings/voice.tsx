import { VoiceNameSchema, type UserSettings, type VoiceName } from '@jarvis/types';
import { Play, Square } from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/button';
import { Labelled, Segmented, Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { capitalized, formatNumber } from '@/i18n/format';
import { useCapabilities } from '@/services/capabilities';
import { saveSettings, useSettings } from '@/services/settings';
import { speak, stopSpeaking, useSpeech } from '@/services/speech';
import { colors } from '@/theme';

const SPEEDS = ['0.75', '1', '1.25', '1.5'] as const;

export default function VoiceSettings() {
  const { t } = useTranslation();
  const { voice } = useSettings();
  const { speech = false, voiceRealtime = false } = useCapabilities() ?? {};
  const playing = useSpeech((state) => state.messageId);
  const save = (change: Partial<UserSettings['voice']>) =>
    void saveSettings({ voice: { ...voice, ...change } });
  const listen = (name: VoiceName) => {
    if (playing === `voice-${name}`) return stopSpeaking();
    void speak(`voice-${name}`, t('voiceSettings.sample'), {
      serverVoice: true,
      speed: voice.speed,
      voice: name,
    });
  };
  const speed = SPEEDS.find((value) => Number(value) === voice.speed) ?? '1';
  return (
    <Screen header={<Header title={t('voiceSettings.title')} />}>
      <Section>
        <Toggle
          title={t('voiceSettings.speakReplies')}
          text={t('voiceSettings.speakRepliesText')}
          value={voice.speakReplies}
          onChange={(speakReplies) => save({ speakReplies })}
        />
      </Section>
      <Labelled label={t('voiceSettings.speed')}>
        <Segmented
          label={t('voiceSettings.speed')}
          value={speed}
          onChange={(value) => save({ speed: Number(value) })}
          options={SPEEDS.map((value) => ({ value, label: `${formatNumber(Number(value))}×` }))}
        />
      </Labelled>
      {(speech || voiceRealtime) && (
        <Section title={t('voiceSettings.voice')} text={t('voiceSettings.voiceText')}>
          {VoiceNameSchema.options.map((name, index) => (
            <View key={name}>
              {index > 0 && <Divider />}
              <Row
                title={capitalized(name)}
                subtitle={name === voice.voice ? t('voiceSettings.selected') : null}
                control={
                  speech ? (
                    <IconButton
                      icon={playing === `voice-${name}` ? Square : Play}
                      label={t('voiceSettings.listen', { name: capitalized(name) })}
                      color={colors.cyan}
                      size={20}
                      onPress={() => listen(name)}
                    />
                  ) : null
                }
                onPress={() => save({ voice: name })}
              />
            </View>
          ))}
        </Section>
      )}
      {!speech && (
        <Text variant="caption" tone="faint" style={styles.note}>
          {t('voiceSettings.deviceVoice')}
        </Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ note: { textAlign: 'center' } });
