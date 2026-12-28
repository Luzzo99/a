import { useTranslation } from '@/i18n';
import { saveSettings, useSettings } from '@/services/settings';
import { prepareVoice, stopSpeaking, useCanSpeak } from '@/services/speech';
import { colors } from '@/theme';
import { IconButton } from './button';
import { Volume2, VolumeX } from './icons';

/** Whether JARVIS answers aloud, and how to change it. There is nothing to choose without a voice. */
export function AloudButton({
  aloud,
  onChange,
}: {
  aloud: boolean;
  onChange: (aloud: boolean) => void;
}) {
  const { t } = useTranslation();
  if (!useCanSpeak()) return null;
  return (
    <IconButton
      icon={aloud ? Volume2 : VolumeX}
      label={t(aloud ? 'talk.quiet' : 'talk.aloud')}
      color={aloud ? colors.text : colors.faint}
      onPress={() => onChange(!aloud)}
    />
  );
}

/** The one of the chats, which remembers the choice. */
export function ReplyAloudButton() {
  const { speakReplies } = useSettings().voice;
  const change = (aloud: boolean) => {
    if (aloud) prepareVoice();
    else stopSpeaking();
    void saveSettings({ voice: { speakReplies: aloud } });
  };
  return <AloudButton aloud={speakReplies} onChange={change} />;
}
