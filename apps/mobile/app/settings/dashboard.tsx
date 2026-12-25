import type { DashboardLayout } from '@jarvis/types';
import { ArrowDown, ArrowUp } from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { IconButton } from '@/components/button';
import { Switch } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Text, useLargeText } from '@/components/text';
import { useTranslation } from '@/i18n';
import { saveSettings, useSettings } from '@/services/settings';
import { colors, radius, space } from '@/theme';

export default function DashboardSettings() {
  const { t } = useTranslation();
  const { dashboard } = useSettings();
  const large = useLargeText();
  const save = (next: DashboardLayout) => void saveSettings({ dashboard: next });
  const move = (index: number, step: -1 | 1) => {
    const next = [...dashboard];
    const [item] = next.splice(index, 1);
    if (item) next.splice(index + step, 0, item);
    save(next);
  };
  return (
    <Screen header={<Header title={t('dashboardSettings.title')} />}>
      <Text tone="muted">{t('dashboardSettings.text')}</Text>
      <View style={styles.list}>
        {dashboard.map((widget, index) => {
          const name = t(`widgets.${widget.id}`);
          return (
            <Animated.View
              key={widget.id}
              layout={LinearTransition.duration(180)}
              style={[styles.item, large && styles.itemLarge]}
            >
              <Text
                variant="callout"
                tone={widget.visible ? 'text' : 'faint'}
                style={[styles.name, large && styles.nameLarge]}
                numberOfLines={2}
              >
                {name}
              </Text>
              <IconButton
                icon={ArrowUp}
                size={19}
                label={t('dashboardSettings.up', { name })}
                disabled={index === 0}
                onPress={() => move(index, -1)}
              />
              <IconButton
                icon={ArrowDown}
                size={19}
                label={t('dashboardSettings.down', { name })}
                disabled={index === dashboard.length - 1}
                onPress={() => move(index, 1)}
              />
              <Switch
                label={name}
                value={widget.visible}
                onChange={(visible) =>
                  save(
                    dashboard.map((other) =>
                      other.id === widget.id ? { ...other, visible } : other,
                    ),
                  )
                }
              />
            </Animated.View>
          );
        })}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.sm },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 58,
    paddingLeft: space.lg,
    paddingRight: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  itemLarge: { flexWrap: 'wrap', justifyContent: 'flex-end', paddingVertical: space.sm },
  name: { flex: 1, fontWeight: '500' },
  // The buttons go under it.
  nameLarge: { flexBasis: '100%' },
});
