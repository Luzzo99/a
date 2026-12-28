import type { Chart } from '@jarvis/types';
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PointerEvent,
} from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { ChartNoAxesColumn, Table2 } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { formatQuantity, formatShort } from '@/i18n/format';
import { colors, radius, series as inks, space } from '@/theme';
import { Corners } from './corners';
import { DataTable } from './data-table';
import { FIXED_ROOM, Text, useTextScale } from './text';

type Series = Chart['series'];

const LETTER = 7.9;

/** Room taken by the longest of some texts, before they are written. */
const roomFor = (texts: string[], scale: number) =>
  Math.ceil(Math.max(0, ...texts.map((text) => text.length)) * LETTER * scale);

function useWidth(): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, ({ nativeEvent }) => setWidth(nativeEvent.layout.width)];
}

/** A chart of an answer. Every value can also be read as a table. */
export function ChartView({ chart }: { chart: Chart }) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  const Icon = asTable ? ChartNoAxesColumn : Table2;
  const title = chart.title || t(`chart.${chart.type}`);
  return (
    <View style={styles.panel} role="figure" aria-label={title}>
      <Text variant="label">{title}</Text>
      {asTable ? (
        <Values chart={chart} />
      ) : (
        <View aria-hidden>
          {chart.type === 'bar' ? <Bars chart={chart} /> : <Lines chart={chart} />}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => setAsTable(!asTable)}
        hitSlop={8}
        style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
      >
        <Icon size={15} color={colors.cyan} />
        <Text variant="caption" tone="cyan">
          {t(asTable ? 'chart.drawing' : 'chart.data')}
        </Text>
      </Pressable>
      <Corners />
    </View>
  );
}

function Values({ chart: { labels, series, unit } }: { chart: Chart }) {
  const { t } = useTranslation();
  const head = [t('chart.label'), ...series.map(({ name }) => name || t('chart.value'))];
  const rows = labels.map((label, index) => [
    label,
    ...series.map(({ values }) => formatQuantity(values[index] ?? null, unit)),
  ]);
  return (
    <DataTable
      rows={[head, ...rows].map((texts) => texts.map((text) => ({ text })))}
      align={[null, ...series.map(() => 'right' as const)]}
    />
  );
}

/** The names of the series, each beside its colour. One alone is already named by the title. */
function Legend({ series, values }: { series: Series; values?: string[] }) {
  if (series.length === 1 && !values) return null;
  return (
    <View style={styles.legend}>
      {series.map(({ name }, index) => (
        <View key={index} style={styles.key}>
          <View
            style={[values ? styles.stroke : styles.swatch, { backgroundColor: inks[index] }]}
          />
          {values && (
            <Text variant="caption" style={styles.figure}>
              {values[index]}
            </Text>
          )}
          {name ? (
            <Text variant="caption" tone="muted">
              {name}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function Bars({ chart: { labels, series, unit } }: { chart: Chart }) {
  const [width, onLayout] = useWidth();
  const scale = Math.min(FIXED_ROOM, useTextScale());
  const all = series.flatMap(({ values }) => values.filter((value) => value !== null));
  const least = Math.min(0, ...all);
  const most = Math.max(0, ...all);
  // The values stand at the end of their bars: the longest bar leaves them their room.
  const written = all.map((value) => formatQuantity(value, unit));
  const unitWidth = Math.max(0, width - roomFor(written, scale) - 8) / (most - least || 1);
  const zero = -least * unitWidth;
  return (
    <View style={styles.bars} onLayout={onLayout}>
      <Legend series={series} />
      {width > 0 &&
        labels.map((label, row) => (
          <View key={row} style={styles.item}>
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {label}
            </Text>
            <View style={styles.group}>
              {series.map(({ values }, index) => {
                const value = values[row] ?? null;
                const long = Math.abs(value ?? 0) * unitWidth;
                const negative = (value ?? 0) < 0;
                return (
                  <View key={index} style={{ height: Math.ceil(18 * scale) }}>
                    <View style={[styles.zero, { left: zero }]} />
                    {value !== null && value !== 0 && (
                      <View
                        style={[
                          styles.bar,
                          negative ? styles.barLeft : styles.barRight,
                          {
                            left: negative ? zero - long : zero,
                            width: Math.max(2, long),
                            backgroundColor: inks[index],
                          },
                        ]}
                      />
                    )}
                    <Text
                      variant="caption"
                      maxFontSizeMultiplier={FIXED_ROOM}
                      numberOfLines={1}
                      style={[
                        styles.figure,
                        styles.value,
                        // Beside a negative bar the free side is the other one.
                        { left: zero + (value && !negative ? Math.max(2, long) : 0) + 6 },
                      ]}
                    >
                      {formatQuantity(value, unit)}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        ))}
    </View>
  );
}

const PLOT_HEIGHT = 168;
/** Above and below the lines, so that nothing touches the edge. */
const MARGIN = 8;

/** Round values that cover all the given ones, from the lowest up. */
export function ticksFor(values: number[]): number[] {
  const least = Math.min(...values);
  const most = Math.max(...values);
  // From zero, unless the differences would no longer be seen.
  const from = least >= 0 && most - least > most * 0.3 ? 0 : least;
  const span = most - from || Math.abs(most) || 1;
  const rough = span / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 2.5, 5].find((size) => size * power >= rough) ?? 10);
  const ticks: number[] = [];
  for (let index = Math.floor(from / step); ; index += 1) {
    ticks.push(Number((index * step).toPrecision(12)));
    if (index * step >= most) return ticks;
  }
}

function Lines({ chart: { labels, series, unit } }: { chart: Chart }) {
  const [width, onLayout] = useWidth();
  const [chosen, setChosen] = useState<number | null>(null);
  const scale = Math.min(FIXED_ROOM, useTextScale());
  const all = series.flatMap(({ values }) => values.filter((value) => value !== null));
  const ticks = ticksFor(all);
  const [bottom = 0] = ticks;
  const top = ticks.at(-1) ?? 1;
  const last = labels.length - 1;
  const at = chosen ?? last;

  const left = roomFor(ticks.map(formatShort), scale) + 8;
  const right = 8;
  const xOf = (index: number) => left + (index / last) * (width - left - right);
  const yOf = (value: number) =>
    MARGIN + (1 - (value - bottom) / (top - bottom)) * (PLOT_HEIGHT - 2 * MARGIN);

  /** Where a value is missing the line is interrupted. */
  const pathOf = (values: readonly (number | null)[]) =>
    values
      .map((value, index) =>
        value === null
          ? ''
          : `${(values[index - 1] ?? null) === null ? 'M' : 'L'}${xOf(index).toFixed(1)} ${yOf(value).toFixed(1)}`,
      )
      .join('');
  const [only] = series;
  const filled =
    series.length === 1 && bottom >= 0 && only?.values.every((value) => value !== null);

  // As many labels as fit side by side, with the first and the last always there.
  const room = roomFor(labels, scale) + 6;
  const most = Math.max(2, Math.floor((width - left) / room));
  const every = Math.max(1, Math.ceil(last / (most - 1)));
  const marked = labels
    .map((label, index) => ({ label, index }))
    .filter(({ index }) => index === last || (index % every === 0 && last - index >= every * 0.6));

  const choose = (x: number) => {
    const index = Math.round(((x - left) / (width - left - right)) * last);
    setChosen(Math.min(last, Math.max(0, index)));
  };
  const touch = ({ nativeEvent }: GestureResponderEvent) => choose(nativeEvent.locationX);
  // With a mouse it is enough to pass over it.
  const isMouse = ({ nativeEvent }: PointerEvent) => nativeEvent.pointerType === 'mouse';
  return (
    <View onLayout={onLayout} style={styles.lines}>
      <View style={styles.reading}>
        <Text variant="caption" tone="muted">
          {labels[at]}
        </Text>
        <Legend
          series={series}
          values={series.map(({ values }) => formatQuantity(values[at] ?? null, unit))}
        />
      </View>
      {width > 0 && (
        <View
          style={styles.touch}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={touch}
          onResponderMove={touch}
          onPointerMove={(event) => isMouse(event) && choose(event.nativeEvent.offsetX)}
          onPointerLeave={(event) => isMouse(event) && setChosen(null)}
        >
          <Svg width={width} height={PLOT_HEIGHT}>
            {ticks.map((tick) => (
              <Line
                key={tick}
                x1={left}
                x2={width - right}
                y1={yOf(tick)}
                y2={yOf(tick)}
                stroke={tick === 0 && bottom < 0 ? colors.lineStrong : colors.line}
                strokeWidth={1}
              />
            ))}
            {filled && only && (
              <Path
                d={`${pathOf(only.values)}L${xOf(last).toFixed(1)} ${yOf(bottom)}L${left} ${yOf(bottom)}Z`}
                fill={inks[0]}
                fillOpacity={0.1}
              />
            )}
            {chosen !== null && (
              <Line
                x1={xOf(at)}
                x2={xOf(at)}
                y1={MARGIN}
                y2={PLOT_HEIGHT - MARGIN}
                stroke={colors.lineStrong}
                strokeWidth={1}
              />
            )}
            {series.map(({ values }, index) => (
              <Path
                key={index}
                d={pathOf(values)}
                stroke={inks[index]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill="none"
              />
            ))}
            {series.map(({ values }, index) => {
              const value = values[at] ?? null;
              return value === null ? null : (
                <Circle
                  key={index}
                  cx={xOf(at)}
                  cy={yOf(value)}
                  r={5}
                  fill={inks[index]}
                  stroke={colors.surface}
                  strokeWidth={2}
                />
              );
            })}
          </Svg>
          {ticks.map((tick) => (
            <Text
              key={tick}
              variant="caption"
              tone="faint"
              numberOfLines={1}
              maxFontSizeMultiplier={FIXED_ROOM}
              style={[styles.tick, { width: left - 8, top: yOf(tick) - 9 * scale }]}
            >
              {formatShort(tick)}
            </Text>
          ))}
        </View>
      )}
      {width > 0 && (
        <View style={{ height: Math.ceil(18 * scale) }}>
          {marked.map(({ label, index }) => (
            <Text
              key={index}
              variant="caption"
              tone="faint"
              numberOfLines={1}
              maxFontSizeMultiplier={FIXED_ROOM}
              style={[
                styles.when,
                { width: room },
                index === 0
                  ? { left, textAlign: 'left' }
                  : index === last
                    ? { right, textAlign: 'right' }
                    : { left: xOf(index) - room / 2, textAlign: 'center' },
              ]}
            >
              {label}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  pressed: { opacity: 0.6 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.xs },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  swatch: { width: 10, height: 10, borderRadius: 2 },
  stroke: { width: 12, height: 3, borderRadius: 2 },
  figure: { fontVariant: ['tabular-nums'], fontWeight: '600' },
  bars: { gap: space.md },
  item: { gap: 2 },
  group: { gap: 2 },
  zero: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    marginLeft: -1,
    backgroundColor: colors.lineStrong,
  },
  bar: { position: 'absolute', top: 3, bottom: 3 },
  barRight: { borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  barLeft: { borderTopLeftRadius: 4, borderBottomLeftRadius: 4 },
  value: { position: 'absolute', top: 0 },
  lines: { gap: space.xs },
  reading: { gap: 2, minHeight: 40 },
  touch: { pointerEvents: 'box-only', touchAction: 'pan-y', cursor: 'pointer' } as object,
  tick: { position: 'absolute', left: 0, textAlign: 'right', fontVariant: ['tabular-nums'] },
  when: { position: 'absolute', top: 0 },
});
