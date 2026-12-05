import { useState, type ReactNode } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import { BarChart, LineChart } from 'react-native-gifted-charts';

import { styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { formatDate, formatRM } from '@/lib/format';

const Y_LABEL_WIDTH = 44;
const axisText = { color: colors.muted, fontSize: 11 };

/** Compact RM axis label: 1250 -> "1.3k". */
function kLabel(label: string): string {
  const n = Number(label);
  if (!Number.isFinite(n)) return label;
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(Math.round(n));
}

/** Round the axis top up to a clean step so gridlines read 0 / 1.5k / 3k / 4.5k / 6k. */
function niceAxis(max: number, sections = 4): { maxValue: number; noOfSections: number } {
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
      <Text style={[axisText, style]}>
        {text}
      </Text>
    );
  }
  return XLabel;
}

/** Measures its own width so charts fill the card on any screen. */
function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(0);
  return [w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

function Tooltip({ title, value }: { title: string; value: string }) {
  return (
    <View
      style={{
        backgroundColor: colors.text,
        borderRadius: radius.sm,
        paddingHorizontal: space.sm,
        paddingVertical: 6,
        minWidth: 96,
      }}
    >
      <Text style={{ color: '#D5DAD7', fontSize: 11 }}>{title}</Text>
      <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>{value}</Text>
    </View>
  );
}

/** Single-series daily revenue line. Days with no sales rows (closed / missing) are skipped, not drawn as 0. */
export function DailyRevenueChart({ points }: { points: { date: string; net_sales: number | null }[] }) {
  const [width, onLayout] = useWidth();
  const open = points.filter((p): p is { date: string; net_sales: number } => p.net_sales != null);
  const plotWidth = Math.max(width - Y_LABEL_WIDTH - 8, 0);
  const n = open.length;
  const every = Math.max(1, Math.ceil(n / 5)); // about 5 x-axis labels
  const initial = 8;
  const spacing = n > 1 ? (plotWidth - initial * 2) / (n - 1) : plotWidth;
  const data = open.map((p, i) => ({
    value: p.net_sales,
    labelComponent: i % every === 0 ? xLabel(formatDate(p.date, false), spacing, i === 0) : undefined,
    date: p.date,
  }));
  const axis = niceAxis(Math.max(...open.map((p) => p.net_sales), 0));

  return (
    <View onLayout={onLayout} accessible accessibilityLabel={`Daily revenue line chart, ${n} trading days`}>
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
          yAxisTextStyle={axisText}
          yAxisThickness={0}
          xAxisThickness={1}
          xAxisColor={colors.border}
          rulesColor={colors.border}
          rulesType="solid"
          disableScroll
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
              <Tooltip title={formatDate(items[0]?.date)} value={formatRM(items[0]?.value, 2)} />
            ),
          }}
        />
      ) : null}
    </View>
  );
}

/** Average revenue per weekday: one hue, value on hover / tap. */
export function WeekdayChart({ profile }: { profile: { day: string; avg_net_sales: number }[] }) {
  const [width, onLayout] = useWidth();
  const plotWidth = Math.max(width - Y_LABEL_WIDTH - 8, 0);
  const slot = plotWidth / Math.max(profile.length, 1);
  const barWidth = Math.min(32, slot * 0.6);
  const spacing = slot - barWidth;
  const data = profile.map((p) => ({ value: p.avg_net_sales, label: p.day, frontColor: colors.primary }));
  const axis = niceAxis(Math.max(...profile.map((p) => p.avg_net_sales), 0));

  return (
    <View onLayout={onLayout} accessible accessibilityLabel="Average revenue by weekday bar chart">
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
          yAxisTextStyle={axisText}
          xAxisLabelTextStyle={axisText}
          yAxisThickness={0}
          xAxisThickness={1}
          xAxisColor={colors.border}
          rulesColor={colors.border}
          rulesType="solid"
          disableScroll
          renderTooltip={(item: { value: number; label: string }) => (
            <View style={{ marginBottom: 4, marginLeft: -barWidth }}>
              <Tooltip title={`Avg ${item.label}`} value={formatRM(item.value)} />
            </View>
          )}
        />
      ) : null}
    </View>
  );
}

/** Direct-labelled horizontal share bars (used instead of a pie). */
export function ShareBars({
  rows,
}: {
  rows: { key: string; label: string; sublabel?: ReactNode; value: string; share: number }[];
}) {
  const max = Math.max(...rows.map((r) => r.share), 1);
  return (
    <View style={{ gap: space.md }}>
      {rows.map((r) => (
        <View key={r.key} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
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
          <View style={{ height: 6, borderRadius: 3, backgroundColor: '#ECEEEB' }}>
            <View
              style={{
                height: 6,
                borderRadius: 3,
                width: `${Math.max((r.share / max) * 100, 1)}%`,
                backgroundColor: colors.primary,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
