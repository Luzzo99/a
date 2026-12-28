import { API } from '@jarvis/types';
import { useRouter, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useJarvisState } from '@/hooks/use-jarvis-state';
import { useTranslation } from '@/i18n';
import { formatNumber } from '@/i18n/format';
import { useCapabilities } from '@/services/capabilities';
import { useManners } from '@/services/manners';
import { useApi } from '@/services/query';
import { useSettings } from '@/services/settings';
import { openVoice } from '@/services/voice/open';
import { colors, space } from '@/theme';
import { tap } from './button';
import type { Place } from './corners';
import { Reading, StateLine, Tiles } from './instruments';
import { Nucleus } from './nucleus';
import { Text, useLargeText } from './text';

/** The nucleus in the middle of its instruments: each one opens what it reads. */
export function Deck({ size, busy }: { size: number; busy: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const large = useLargeText();
  const settings = useSettings();
  const capabilities = useCapabilities();
  const { data } = useApi(API.getDashboard);
  const { mood, text } = useJarvisState(busy);
  const manners = useManners();
  const number = (value: number | undefined) => (value === undefined ? '—' : formatNumber(value));
  const readings: { place: Place; label: string; value: string; href: Href }[] = [
    {
      place: 'topLeft',
      label: t('autonomy.title'),
      ...(data?.lockedAt
        ? { value: t('home.state.locked'), href: '/settings/security' }
        : { value: t(`autonomy.${settings.autonomyMode}`), href: '/settings/autonomy' }),
    },
    {
      place: 'topRight',
      label: t('agents.title'),
      value: number(data?.agentCount),
      href: '/agents',
    },
    {
      place: 'bottomLeft',
      label: t('memory.title'),
      value: number(data?.memoryCount),
      href: '/memory',
    },
    {
      place: 'bottomRight',
      label: t('home.tools'),
      value: number(data?.toolCount),
      href: '/settings/tools',
    },
  ];
  const instruments = readings.map(({ href, ...reading }, index) => (
    <Reading
      key={reading.place}
      {...reading}
      delay={500 + index * 120}
      onPress={() => router.push(href)}
    />
  ));
  return (
    <View style={styles.deck}>
      <View style={[styles.stage, { height: size }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('nucleus.talk')}
          onPress={() => {
            tap();
            openVoice();
          }}
        >
          <Nucleus size={size} mood={mood} opens />
        </Pressable>
        {!large && instruments}
      </View>
      <StateLine mood={mood} text={text}>
        {capabilities && (
          <Text variant="tag" tone="faint" style={styles.brain}>
            {t(`home.brain.${capabilities.ai}`)}
          </Text>
        )}
      </StateLine>
      <Text variant="caption" tone="faint" align="center">
        {t('home.talk', manners)}
      </Text>
      {large && <Tiles>{instruments}</Tiles>}
    </View>
  );
}

const styles = StyleSheet.create({
  deck: { gap: space.sm },
  stage: { alignItems: 'center', justifyContent: 'center' },
  brain: { borderLeftWidth: 1, borderColor: colors.lineStrong, paddingLeft: space.sm },
});
