import { addressKey } from '@jarvis/shared';
import { costOf, type Citations, type Offers } from '@jarvis/types';
import { Pressable, StyleSheet, View } from 'react-native';
import { TriangleAlert } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { formatDate, formatMoney, formatTime } from '@/i18n/format';
import { openLink } from '@/services/links';
import { colors, radius, space } from '@/theme';
import { Corners } from './corners';
import { Chip } from './surface';
import { Text, useLargeText } from './text';

/** What several shops ask for the same thing, from the cheapest. */
export function OffersView({
  compared: { product, currency, offers },
  citations: { unverifiedLinks, unverifiedPrices },
  at,
}: {
  compared: Offers;
  citations: Citations;
  at: string | null;
}) {
  const { t } = useTranslation();
  const large = useLargeText();
  const among = (urls: string[], url: string) =>
    urls.some((other) => addressKey(other) === addressKey(url));
  const rows = offers.map((offer) => {
    const invented = among(unverifiedLinks, offer.url);
    return {
      ...offer,
      invented,
      doubtful: invented || among(unverifiedPrices, offer.url),
      // In cents, where sums and differences are exact.
      total: Math.round(costOf(offer) * 100),
    };
  });
  // Only what is known is compared: a price that nobody has read, or without its shipping, is not.
  const certain = rows.filter(({ doubtful }) => !doubtful);
  const lowest = certain.find(({ shipping }) => shipping !== null) ?? certain[0];
  const money = (cents: number) => formatMoney(cents, currency);
  return (
    <View style={styles.panel} role="figure" aria-label={product}>
      <Text variant="label">{product}</Text>
      <View>
        {rows.map((row, index) => (
          <Pressable
            key={index}
            accessibilityRole="link"
            onPress={() => void openLink(row.url, { doubtful: row.invented })}
            style={({ pressed }) => [
              styles.offer,
              large && styles.stacked,
              index > 0 && styles.next,
              pressed && styles.pressed,
            ]}
          >
            <View style={[styles.shop, large && styles.whole]}>
              <Text variant="callout" style={styles.name}>
                {row.shop}
              </Text>
              {row.note ? (
                <Text variant="caption" tone="muted">
                  {row.note}
                </Text>
              ) : null}
              {row.doubtful ? (
                <Chip icon={TriangleAlert} tone="warning" label={t('offers.doubtful')} />
              ) : (
                row === lowest &&
                rows.length > 1 && (
                  <Chip
                    tone="success"
                    label={t(row.shipping === null ? 'offers.lowestWithout' : 'offers.lowest')}
                  />
                )
              )}
            </View>
            <View style={large ? styles.whole : styles.cost}>
              <Text variant="heading" tone={row === lowest ? 'cyan' : 'text'} style={styles.figure}>
                {money(row.total)}
              </Text>
              <Text variant="caption" tone="muted" align={large ? 'left' : 'right'}>
                {row.shipping === null
                  ? t('offers.unknownShipping')
                  : row.shipping === 0
                    ? t('offers.freeShipping')
                    : t('offers.withShipping', {
                        price: money(Math.round(row.price * 100)),
                        shipping: money(Math.round(row.shipping * 100)),
                      })}
              </Text>
              {lowest && !row.doubtful && row.total > lowest.total && (
                <Text variant="caption" tone="faint" style={styles.figure}>
                  {t('offers.more', { amount: money(row.total - lowest.total) })}
                </Text>
              )}
            </View>
          </Pressable>
        ))}
      </View>
      <View>
        {rows.some(({ doubtful }) => doubtful) && (
          <Text variant="caption" tone="warning">
            {t('offers.doubtfulText')}
          </Text>
        )}
        {at && (
          <Text variant="caption" tone="faint">
            {t('offers.when', { date: formatDate(at), time: formatTime(at) })}
          </Text>
        )}
      </View>
      <Corners />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  offer: { flexDirection: 'row', gap: space.md, paddingVertical: space.md },
  stacked: { flexDirection: 'column', gap: space.xs },
  next: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  pressed: { backgroundColor: colors.pressed },
  shop: { flex: 1, minWidth: 0, gap: space.xs, alignItems: 'flex-start' },
  whole: { flex: 0, alignSelf: 'stretch' },
  name: { fontWeight: '600' },
  cost: { maxWidth: '55%', alignItems: 'flex-end' },
  figure: { fontVariant: ['tabular-nums'] },
});
