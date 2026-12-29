import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from '@/i18n';
import { stopSpeaking } from '@/services/speech';
import { dropNotices } from '@/services/voice/notices';
import { openVoice } from '@/services/voice/open';
import { tap } from './button';
import { Nucleus, type NucleusMood } from './nucleus';

/** A touch on the nucleus leads where one talks with JARVIS or, while he is speaking, silences him. */
export function NucleusButton({
  size,
  mood,
  opens = false,
  style,
}: {
  size: number;
  mood: NucleusMood;
  opens?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const isSpeaking = mood === 'speaking';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(isSpeaking ? 'voice.interrupt' : 'nucleus.talk')}
      onPress={() => {
        tap();
        if (!isSpeaking) return openVoice();
        dropNotices();
        stopSpeaking();
      }}
      style={({ pressed }) => [style, pressed && { opacity: 0.75 }]}
    >
      <Nucleus size={size} mood={mood} opens={opens} />
    </Pressable>
  );
}
