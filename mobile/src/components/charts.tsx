import { useState, type ReactNode } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import { BarChart, LineChart } from 'react-native-gifted-charts';

import { GrowBar } from '@/components/friendly';
import { styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate, formatRM } from '@/lib/format';
import { PressableScale } from '@/lib/motion';
import { weekdayShort } from '@/lib/serverText';
import { useTheme } from '@/theme';

export const Y_LABEL_WIDTH = 44;
export const axisText = () => ({ color: colors.muted, fontSize: 11 });

/** Compact RM axis label: 1250 -> "1.3k". */
export function kLabel(label: string): string {
  const n = Number(label);
  if (!Number.isFinite(n)) return label;
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(Math.round(n));
}

/** Round the axis top up to a clean step so gridlines read 0 / 1.5k / 3k / 4.5k / 6k. */
export function niceAxis(max: number, sections = 4): { maxValue: number; noOfSections: number } {
  const raw = Math.max(max, 1) / sections;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.5, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  return { maxValue: step * sections, noOfSections: sections };
}

const X_LABEL_WIDTH = 56;

/** Fixed-width x label centred on its point (the library's own label box is one point-spacing wide). */
function xLabel(text: string, spacing: number, first: boolean) {
  // The first label is left-aligned on its point so it is not clipped by the y-axis.
  const style = first
    ? { width: X_LABEL_WIDTH, marginLeft: spacing / 2 - 4, textAlign: 'left' as const }
    : { width: X_LABEL_WIDTH, marginLeft: spacing / 2 - X_LABEL_WIDTH / 2, textAlign: 'center' as const };
  function XLabel() {
    return (
      <Text style={[axisText(), style]}>
        {text}
      </Text>
    );
  }
  return XLabel;
}

/** Measures its own width so charts fill the card on any screen. */
export function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(0);
  return [w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

export function Tooltip({ title, value, detail }: { title: string; value: string; detail?: string }) {
  useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.tooltipBg,
        borderRadius: radius.sm,
        paddingHorizontal: space.sm,
        paddingVertical: 6,
        minWidth: 96,
      }}
    >
      <Text style={{ color: colors.tooltipMuted, fontSize: 11 }}>{title}</Text>
      <Text style={{ color: colors.tooltipText, fontSize: 13, fontWeight: '600' }}>{value}</Text>
      {detail ? <Text style={{ color: colors.tooltipMuted, fontSize: 11 }}>{detail}</Text> : null}
    </View>
  );
}

type DayValue = { date: string; value: number | null };

/** Single-series daily line. Days with no value (closed / missing) are skipped, not drawn as 0. */
export function DailyLineChart({
  points,
  formatValue = (v) => formatRM(v, 2),
  label,
}: {
  points: DayValue[];
  formatValue?: (v: number) => string;
  label?: string;
}) {
  useTheme();
  const { t } = useI18n();
  const [width, onLayout] = useWidth();
  const open = points.filter((p): p is { date: string; value: number } => p.value != null);
  const plotWidth = Math.max(width - Y_LABEL_WIDTH - 8, 0);
  const n = open.length;
  const every = Math.max(1, Math.ceil(n / 5)); // about 5 x-axis labels
  const initial = 8;
  const spacing = n > 1 ? (plotWidth - initial * 2) / (n - 1) : plotWidth;
  const data = open.map((p, i) => ({
    value: p.value,
    labelComponent: i % every === 0 ? xLabel(formatDate(p.date, false), spacing, i === 0) : undefined,
    date: p.date,
  }));
  const axis = niceAxis(Math.max(...open.map((p) => p.value), 0));

  return (
    <View onLayout={onLayout} accessible accessibilityLabel={t('chart.a11yLine', { label: label ?? t('home.dailySales'), n })}>
      {width > 0 && n > 0 ? (
        <LineChart
          // Remount when the period changes so a pinned tooltip never points at a stale day.
          key={`${open[0]?.date}-${n}-${width}`}
          data={data}
          width={plotWidth}
          height={180}
          spacing={spacing}
          initialSpacing={initial}
          endSpacing={initial}
          color={colors.primary}
          thickness={2}
          areaChart
          startFillColor={colors.primary}
          endFillColor={colors.primary}
          startOpacity={0.16}
          endOpacity={0.02}
          hideDataPoints
          {...axis}
          yAxisLabelWidth={Y_LABEL_WIDTH}
          formatYLabel={kLabel}
          yAxisTextStyle={axisText()}
          yAxisThickness={0}
          xAxisThickness={1}
          xAxisColor={colors.border}
          rulesColor={colors.border}
          rulesType="solid"
          disableScroll
          isAnimated
          animationDuration={900}
          pointerConfig={{
            showPointerStrip: true,
            pointerStripColor: colors.muted,
            pointerStripWidth: 1,
            pointerColor: colors.primary,
            radius: 5,
            pointerLabelWidth: 110,
            pointerLabelHeight: 48,
            autoAdjustPointerLabelPosition: true,
            activatePointersOnLongPress: false,
            activatePointersInstantlyOnTouch: true,
            persistPointer: true, // tap a day and its value stays visible after lifting the finger
            pointerLabelComponent: (items: { value: number; date?: string }[]) => (
              <Tooltip title={formatDate(items[0]?.date)} value={formatValue(items[0]?.value ?? 0)} />
            ),
          }}
        />
      ) : null}
    </View>
  );
}

/** Average per weekday: one hue, value on hover / tap. */
export function WeekdayChart({
  profile,
  formatValue = (v) => formatRM(v),
  label,
}: {
  profile: { day: string; value: number }[];
  formatValue?: (v: number) => string;
  label?: string;
}) {
  useTheme();
  const { t } = useI18n();
  const [width, onLayout] = useWidth();
  const plotWidth = Math.max(width - Y_LABEL_WIDTH - 8, 0);
  const slot = plotWidth / Math.max(profile.length, 1);
  const barWidth = Math.min(32, slot * 0.6);
  const spacing = slot - barWidth;
  // The best weekday stands out in the accent colour.
  const best = Math.max(...profile.map((p) => p.value), 0);
  const data = profile.map((p) => ({
    value: p.value,
    label: weekdayShort(p.day),
    frontColor: p.value === best ? colors.accent : colors.primary,
  }));
  const axis = niceAxis(Math.max(...profile.map((p) => p.value), 0));

  return (
    <View onLayout={onLayout} accessible accessibilityLabel={t('chart.a11yBar', { label: label ?? t('home.byWeekday') })}>
      {width > 0 && data.length ? (
        <BarChart
          data={data}
          width={plotWidth}
          height={160}
          barWidth={barWidth}
          spacing={spacing}
          initialSpacing={spacing / 2}
          barBorderTopLeftRadius={4}
          barBorderTopRightRadius={4}
          {...axis}
          yAxisLabelWidth={Y_LABEL_WIDTH}
          formatYLabel={kLabel}
          yAxisTextStyle={axisText()}
          xAxisLabelTextStyle={axisText()}
          yAxisThickness={0}
          xAxisThickness={1}
          xAxisColor={colors.border}
          rulesColor={colors.border}
          rulesType="solid"
          disableScroll
          isAnimated
          animationDuration={700}
          renderTooltip={(item: { value: number; label: string }) => (
            <View style={{ marginBottom: 4, marginLeft: -barWidth }}>
              <Tooltip title={`${t('day.average')} · ${item.label}`} value={formatValue(item.value)} />
            </View>
          )}
        />
      ) : null}
    </View>
  );
}

const MEDALS = ['#D4A017', '#A2ABB0', '#B8733E'];

/** Direct-labelled horizontal share bars (used instead of a pie); bars grow in one after another. */
export function ShareBars({
  rows,
  ranked = false,
}: {
  rows: { key: string; label: string; sublabel?: ReactNode; value: string; share: number; onPress?: () => void }[];
  /** Show 1, 2, 3… in a circle, gold / silver / bronze for the top three. */
  ranked?: boolean;
}) {
  useTheme();
  const max = Math.max(...rows.map((r) => r.share), 1);
  return (
    <View style={{ gap: space.md }}>
      {rows.map((r, i) => (
        <PressableScale key={r.key} style={{ gap: 6 }} onPress={r.onPress}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
            {ranked ? (
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: i < 3 ? MEDALS[i] : colors.track,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: i < 3 ? '#FFFFFF' : colors.muted }}>{i + 1}</Text>
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              <Text style={[styles.body, { fontWeight: '500' }]} numberOfLines={1}>
                {r.label}
              </Text>
              {r.sublabel ? <Text style={[styles.muted, { fontSize: 12 }]}>{r.sublabel}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[styles.body, { fontWeight: '600' }]}>{r.value}</Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>{r.share.toFixed(1)}%</Text>
            </View>
          </View>
          <GrowBar pct={(r.share / max) * 100} delay={i * 90} color={ranked && i === 0 ? colors.accent : colors.primary} />
        </PressableScale>
      ))}
    </View>
  );
}
