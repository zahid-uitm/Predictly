import { useState } from 'react';
import { Platform, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { ForecastPoint } from '@/api/types';
import { Tooltip, Y_LABEL_WIDTH, kLabel, niceAxis, useWidth } from '@/components/charts';
import { styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate, formatRM } from '@/lib/format';
import { useTheme } from '@/theme';

const HEIGHT = 230;
// SVG text defaults to a serif face on web; match the app's sans-serif UI font.
const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined;
const PAD = { top: 14, right: 10, bottom: 26 };
const MIN_LABEL_GAP = 60;
const LABEL_HALF = 22; // about half the width of a date label such as 17 Nov

type Slot =
  | { kind: 'actual'; date: string; value: number | null }
  | { kind: 'forecast'; date: string; point: ForecastPoint };

/**
 * Recent actual sales followed by the forecast, with the forecast's 80% range as a band.
 * Tap or drag across the chart to read a day; the selection stays after lifting the finger.
 */
export function ForecastChart({
  history,
  forecast,
  coverage,
  innerCoverage = null,
}: {
  history: { date: string; actual: number | null }[];
  forecast: ForecastPoint[];
  coverage: number;
  innerCoverage?: number | null;
}) {
  useTheme();
  const { t } = useI18n();
  const [width, onLayout] = useWidth();
  const [selected, setSelected] = useState<number | null>(null);

  const slots: Slot[] = [
    ...history.map((h) => ({ kind: 'actual' as const, date: h.date, value: h.actual })),
    ...forecast.map((p) => ({ kind: 'forecast' as const, date: p.date, point: p })),
  ];
  const n = slots.length;
  const left = Y_LABEL_WIDTH;
  const plotW = Math.max(width - left - PAD.right, 1);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const step = n > 1 ? plotW / (n - 1) : plotW;
  const { maxValue, noOfSections } = niceAxis(
    Math.max(...history.map((h) => h.actual ?? 0), ...forecast.map((p) => p.upper), 0),
  );
  const x = (i: number) => left + i * step;
  const y = (v: number) => PAD.top + plotH * (1 - v / maxValue);
  const h0 = history.length; // index of the first forecast day

  // Actual line, broken at closed days.
  let actualPath = '';
  let pen = false;
  history.forEach((h, i) => {
    if (h.actual == null) {
      pen = false;
      return;
    }
    actualPath += `${pen ? 'L' : 'M'}${x(i)},${y(h.actual)} `;
    pen = true;
  });

  // Forecast line continues from the last actual day so the two read as one timeline.
  const lastActual = [...history].reverse().find((h) => h.actual != null);
  const lastIdx = lastActual ? history.lastIndexOf(lastActual) : -1;
  let fcPath = lastIdx >= 0 && lastActual?.actual != null ? `M${x(lastIdx)},${y(lastActual.actual)} ` : '';
  forecast.forEach((p, j) => {
    fcPath += `${fcPath ? 'L' : 'M'}${x(h0 + j)},${y(p.yhat)} `;
  });

  const band =
    forecast.length > 0
      ? `M${forecast.map((p, j) => `${x(h0 + j)},${y(p.upper)}`).join(' L')} L${[...forecast]
          .reverse()
          .map((p, j) => `${x(h0 + forecast.length - 1 - j)},${y(p.lower)}`)
          .join(' L')} Z`
      : '';

  const hasInner = forecast.length > 0 && forecast.every((p) => p.lower_50 != null && p.upper_50 != null);
  const innerBand = hasInner
    ? `M${forecast.map((p, j) => `${x(h0 + j)},${y(p.upper_50!)}`).join(' L')} L${[...forecast]
        .reverse()
        .map((p, j) => `${x(h0 + forecast.length - 1 - j)},${y(p.lower_50!)}`)
        .join(' L')} Z`
    : '';

  // Space date labels by pixels, not by a fixed count: a label like 17 Nov is ~40 px wide, so keep centres 60 px apart.
  const labelEvery = Math.max(1, Math.ceil(n / 5), Math.ceil(MIN_LABEL_GAP / Math.max(step, 1)));
  const ticks = Array.from({ length: noOfSections + 1 }, (_, k) => (maxValue / noOfSections) * k);

  function pick(e: GestureResponderEvent) {
    const i = Math.round((e.nativeEvent.locationX - left) / step);
    setSelected(Math.min(Math.max(i, 0), n - 1));
  }

  const sel = selected != null && selected < n ? slots[selected] : null;
  const selValue = sel ? (sel.kind === 'actual' ? sel.value : sel.point.yhat) : null;
  const tipW = 200;
  const tipLeft = sel ? Math.min(Math.max(x(selected!) - tipW / 2, 0), width - tipW) : 0;

  return (
    <View style={{ gap: space.sm }}>
      <Legend coverage={coverage} innerCoverage={hasInner ? (innerCoverage ?? 0.5) : null} />
      <View
        onLayout={onLayout}
        style={{ height: HEIGHT }}
        accessible
        accessibilityLabel={t('chart.a11yForecast', { past: history.length, n: forecast.length })}
      >
        {width > 0 ? (
          <>
            <Svg width={width} height={HEIGHT}>
              {ticks.map((v) => (
                <Line key={v} x1={left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke={colors.border} strokeWidth={1} />
              ))}
              {ticks.map((v) => (
                <SvgText fontFamily={FONT} key={`l${v}`} x={left - 8} y={y(v) + 4} fontSize={11} fill={colors.muted} textAnchor="end">
                  {kLabel(String(v))}
                </SvgText>
              ))}
              {band ? <Path d={band} fill={colors.primary} fillOpacity={0.14} /> : null}
              {innerBand ? <Path d={innerBand} fill={colors.primary} fillOpacity={0.22} /> : null}
              {forecast.length > 0 && h0 > 0 ? (
                <>
                  <Line
                    x1={x(h0 - 0.5)}
                    x2={x(h0 - 0.5)}
                    y1={PAD.top}
                    y2={PAD.top + plotH}
                    stroke={colors.muted}
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                  <SvgText fontFamily={FONT} x={x(h0 - 0.5) + 4} y={PAD.top + 10} fontSize={11} fill={colors.muted}>
                    {t('chart.forecastLabel')}
                  </SvgText>
                </>
              ) : null}
              <Path d={actualPath} stroke={colors.text} strokeWidth={2} fill="none" strokeLinejoin="round" />
              <Path d={fcPath} stroke={colors.primary} strokeWidth={2} fill="none" strokeDasharray="6 4" strokeLinejoin="round" />
              {slots.map((s, i) =>
                i % labelEvery === 0 ? (
                  <SvgText
                    fontFamily={FONT}
                    key={s.date}
                    x={x(i)}
                    y={HEIGHT - 8}
                    fontSize={11}
                    fill={colors.muted}
                    textAnchor={i === 0 ? 'start' : x(i) + LABEL_HALF > width ? 'end' : 'middle'}
                  >
                    {formatDate(s.date, false)}
                  </SvgText>
                ) : null,
              )}
              {sel ? (
                <>
                  <Line x1={x(selected!)} x2={x(selected!)} y1={PAD.top} y2={PAD.top + plotH} stroke={colors.muted} strokeWidth={1} />
                  {selValue != null ? (
                    <Circle
                      cx={x(selected!)}
                      cy={y(selValue)}
                      r={5}
                      fill={sel.kind === 'actual' ? colors.text : colors.primary}
                      stroke={colors.card}
                      strokeWidth={2}
                    />
                  ) : null}
                </>
              ) : null}
              {/* Transparent hit area: bigger than the marks, as the whole plot is tappable. */}
              <Rect x={0} y={0} width={width} height={HEIGHT} fill="transparent" />
            </Svg>
            <View
              style={{ position: 'absolute', left: 0, top: 0, width, height: HEIGHT }}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={pick}
              onResponderMove={pick}
            />
            {sel ? (
              <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: tipLeft, width: tipW }}>
                {sel.kind === 'actual' ? (
                  <Tooltip
                    title={formatDate(sel.date)}
                    value={sel.value == null ? t('chart.noSales') : formatRM(sel.value, 2)}
                    detail={t('chart.actual')}
                  />
                ) : (
                  <Tooltip
                    title={`${formatDate(sel.date)} · ${t('chart.forecast')}`}
                    value={formatRM(sel.point.yhat)}
                    detail={
                      sel.point.lower_50 != null && sel.point.upper_50 != null
                        ? `${t('chart.tipLikely', { lo: formatRM(sel.point.lower_50), hi: formatRM(sel.point.upper_50) })}\n${t('chart.tipPossible', { lo: formatRM(sel.point.lower), hi: formatRM(sel.point.upper) })}`
                        : t('chart.tipPossible', { lo: formatRM(sel.point.lower), hi: formatRM(sel.point.upper) })
                    }
                  />
                )}
              </View>
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  );
}

function Legend({ innerCoverage }: { coverage: number; innerCoverage: number | null }) {
  useTheme();
  const { t } = useI18n();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
      <LegendItem label={t('chart.actual')}>
        <View style={{ width: 18, height: 2, backgroundColor: colors.text }} />
      </LegendItem>
      <LegendItem label={t('chart.forecast')}>
        <Svg width={18} height={4}>
          <Line x1={0} x2={18} y1={2} y2={2} stroke={colors.primary} strokeWidth={2} strokeDasharray="5 3" />
        </Svg>
      </LegendItem>
      {innerCoverage ? (
        <LegendItem label={t('chart.mostLikely')}>
          <View style={{ width: 14, height: 10, backgroundColor: colors.primary, opacity: 0.36, borderRadius: 2 }} />
        </LegendItem>
      ) : null}
      <LegendItem label={t('chart.possible')}>
        <View style={{ width: 14, height: 10, backgroundColor: colors.primary, opacity: 0.14, borderRadius: 2 }} />
      </LegendItem>
    </View>
  );
}

function LegendItem({ label, children }: { label: string; children: React.ReactNode }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {children}
      <Text style={[styles.muted, { fontSize: 12 }]}>{label}</Text>
    </View>
  );
}
