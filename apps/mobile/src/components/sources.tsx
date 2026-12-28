import {
  addressKey,
  extractUrls,
  kindOfSite,
  siteOf,
  withoutDrawings,
  type SiteKind,
} from '@jarvis/shared';
import type { Citations, Source } from '@jarvis/types';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  BookOpen,
  CodeXml,
  Globe,
  Landmark,
  MessagesSquare,
  Microscope,
  Newspaper,
  Store,
  TriangleAlert,
  type LucideIcon,
} from '@/components/icons';
import { useTranslation } from '@/i18n';
import { openLink } from '@/services/links';
import { PAGE_MARGIN, colors, radius, space } from '@/theme';
import { FIXED_ROOM, Text, useTextScale } from './text';

const ICONS: Record<SiteKind, LucideIcon> = {
  official: Landmark,
  science: Microscope,
  reference: BookOpen,
  documentation: CodeXml,
  news: Newspaper,
  shop: Store,
  community: MessagesSquare,
  other: Globe,
};

const CARD_WIDTH = 208;

/** The pages a text comes from, with what is known of each and what to be careful about. */
export function Sources({ text, citations }: { text: string; citations: Citations }) {
  const { t } = useTranslation();
  const width = CARD_WIDTH * Math.min(FIXED_ROOM, useTextScale());
  const { sources, unverifiedLinks } = citations;
  // Those in a comparison of prices are explained there.
  const written = new Set(extractUrls(withoutDrawings(text)).map(addressKey));
  const doubtful = unverifiedLinks.filter((url) => written.has(addressKey(url))).length;
  const cautions = [
    sources.length > 0 && sources.every(({ url }) => kindOfSite(url) === 'community')
      ? t('sources.community')
      : sources.length === 1 && !sources[0]?.read && t('sources.single'),
    doubtful > 0 && t('sources.doubtful', { count: doubtful }),
  ].filter((caution) => caution !== false);
  if (sources.length === 0 && cautions.length === 0) return null;
  return (
    <View style={styles.all}>
      {sources.length > 0 && (
        <View style={styles.found}>
          <Text variant="label" tone="muted">
            {t('sources.title')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={styles.cards}
          >
            {sources.map((source) => (
              <SourceCard key={source.url} source={source} width={width} />
            ))}
          </ScrollView>
        </View>
      )}
      {cautions.map((caution) => (
        <View key={caution} style={styles.caution}>
          <TriangleAlert size={15} color={colors.warning} style={styles.sign} />
          <Text variant="caption" tone="muted" style={styles.grow}>
            {caution}
          </Text>
        </View>
      ))}
    </View>
  );
}

function SourceCard({ source: { url, title, read }, width }: { source: Source; width: number }) {
  const { t } = useTranslation();
  const kind = kindOfSite(url);
  const Icon = ICONS[kind];
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void openLink(url)}
      style={({ pressed }) => [styles.card, { width }, pressed && styles.pressed]}
    >
      <View style={styles.site}>
        <Icon size={15} color={colors.cyan} />
        <Text variant="caption" tone="cyan" numberOfLines={1} style={styles.grow}>
          {siteOf(url)}
        </Text>
      </View>
      {title ? (
        <Text variant="callout" numberOfLines={2} style={styles.title}>
          {title}
        </Text>
      ) : null}
      <Text variant="caption" tone="muted" style={styles.kind}>
        {[t(`sources.kinds.${kind}`), read && t('sources.read')].filter(Boolean).join(' · ')}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  all: { gap: space.sm },
  found: { gap: space.xs },
  // They go on beyond the margins of the page, which shows that there are others.
  scroll: { flexGrow: 0, marginHorizontal: -PAGE_MARGIN },
  cards: { gap: space.sm, paddingHorizontal: PAGE_MARGIN },
  card: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.pressed },
  site: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontWeight: '500' },
  kind: { marginTop: 'auto' },
  caution: { flexDirection: 'row', gap: 6 },
  sign: { marginTop: 2 },
});
