import { Text, View } from 'react-native';

import type { Contribution } from '@/api/types';
import { styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatRM } from '@/lib/format';
import { factorLabel } from '@/lib/serverText';
import { useTheme } from '@/theme';

/** Diverging pair: up = brand teal, down = amber. Direction is always also given by the +/- sign in text. */

export function signedRM(v: number, decimals = 0): string {
  const s = formatRM(Math.abs(v), decimals);
  return `${v >= 0 ? '+' : '−'}${s}`;
}

/**
 * Uncertainty on one number line: the 80% range (light), the 50% range (darker) inside it,
 * and the forecast as a marker. Bounds are labelled directly.
 */
export function RangeBar({
  forecast,
  lower,
  upper,
  lower50,
  upper50,
  coverage,
  innerCoverage,
}: {
  forecast: number;
  lower: number;
  upper: number;
  lower50?: number;
  upper50?: number;
  coverage: number;
  innerCoverage?: number | null;
}) {
  useTheme();
  const { t } = useI18n();
  const pad = (upper - lower) * 0.08 || 1;
  const lo = Math.max(lower - pad, 0);
  const hi = upper + pad;
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%` as const;
  const inner = lower50 != null && upper50 != null;

  return (
    <View
      style={{ gap: space.sm }}
      accessible
      accessibilityLabel={t('range.a11y', { f: formatRM(forecast), lo: formatRM(lower), hi: formatRM(upper) })}
    >
      <View style={{ height: 34, justifyContent: 'center' }}>
        <View style={{ position: 'absolute', left: 0, right: 0, height: 2, backgroundColor: colors.border, top: 16 }} />
        <View
          style={{
            position: 'absolute',
            left: pos(lower),
            width: `${((upper - lower) / (hi - lo)) * 100}%`,
            top: 8,
            height: 18,
            borderRadius: 4,
            backgroundColor: colors.primary,
            opacity: 0.18,
          }}
        />
        {inner ? (
          <View
            style={{
              position: 'absolute',
              left: pos(lower50!),
              width: `${((upper50! - lower50!) / (hi - lo)) * 100}%`,
              top: 8,
              height: 18,
              borderRadius: 4,
              backgroundColor: colors.primary,
              opacity: 0.42,
            }}
          />
        ) : null}
        <View
          style={{
            position: 'absolute',
            left: pos(forecast),
            marginLeft: -2,
            top: 2,
            width: 4,
            height: 30,
            borderRadius: 2,
            backgroundColor: colors.text,
          }}
        />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[styles.muted, { fontSize: 12 }]}>{formatRM(lower)}</Text>
        <Text style={[styles.body, { fontSize: 13, fontWeight: '600' }]}>{formatRM(forecast)}</Text>
        <Text style={[styles.muted, { fontSize: 12 }]}>{formatRM(upper)}</Text>
      </View>
      <View style={{ gap: 4 }}>
        {inner ? (
          <Legend swatchOpacity={0.42}>
            {t('range.mostLikely', { lo: formatRM(lower50!), hi: formatRM(upper50!) })} ({t('range.mostLikelyNote')})
          </Legend>
        ) : null}
        <Legend swatchOpacity={0.18}>
          {t('range.possible', { lo: formatRM(lower), hi: formatRM(upper) })} ({t('range.possibleNote')})
        </Legend>
      </View>
    </View>
  );
}

function Legend({ swatchOpacity, children }: { swatchOpacity: number; children: React.ReactNode }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <View style={{ width: 14, height: 10, borderRadius: 2, backgroundColor: colors.primary, opacity: swatchOpacity }} />
      <Text style={[styles.muted, { fontSize: 13, flex: 1 }]}>{children}</Text>
    </View>
  );
}

const MAX_ROWS = 6;

/**
 * Waterfall: start value, each factor's push up or down, and the result.
 * Small factors beyond the top six are folded into "Other smaller effects".
 */
export function Waterfall({
  base,
  baseLabel,
  contributions,
  total,
  totalLabel,
}: {
  base: number;
  baseLabel: string;
  contributions: Contribution[];
  total: number;
  totalLabel?: string;
}) {
  useTheme();
  const { t } = useI18n();
  const sorted = [...contributions].map((c) => ({ ...c, label: factorLabel(c.key, c.label) })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const shown = sorted.slice(0, MAX_ROWS);
  const rest = sorted.slice(MAX_ROWS).reduce((s, c) => s + c.value, 0);
  const rows = Math.abs(rest) >= 0.5 ? [...shown, { key: 'other', label: t('day.other'), value: rest }] : shown;

  // Running totals; the scale covers every intermediate value (it does not start at zero: bars show changes).
  const points = [base];
  rows.forEach((r) => points.push(points[points.length - 1] + r.value));
  const lo = Math.min(...points, total);
  const hi = Math.max(...points, total);
  const span = hi - lo || 1;
  const pct = (v: number) => ((v - lo) / span) * 100;

  return (
    <View style={{ gap: space.md }}>
      <WaterRow label={baseLabel} value={formatRM(base)} muted>
        <Marker at={pct(base)} color={colors.muted} />
      </WaterRow>
      {rows.map((r, i) => {
        const from = points[i];
        const to = points[i + 1];
        const left = Math.min(pct(from), pct(to));
        const width = Math.max(Math.abs(pct(to) - pct(from)), 1.5);
        return (
          <WaterRow key={r.key} label={r.label} value={signedRM(r.value)}>
            <View
              style={{
                position: 'absolute',
                left: `${left}%`,
                width: `${width}%`,
                height: 12,
                top: 4,
                borderRadius: 3,
                backgroundColor: r.value >= 0 ? colors.primary : colors.accent,
              }}
            />
          </WaterRow>
        );
      })}
      <WaterRow label={totalLabel ?? t('day.result')} value={formatRM(total)} bold>
        <Marker at={pct(total)} color={colors.text} />
      </WaterRow>
    </View>
  );
}

function WaterRow({
  label,
  value,
  children,
  bold,
  muted,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
  bold?: boolean;
  muted?: boolean;
}) {
  useTheme();
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
        <Text style={[muted ? styles.muted : styles.body, { flex: 1, fontSize: 14, fontWeight: bold ? '700' : '400' }]}>
          {label}
        </Text>
        <Text style={[styles.body, { fontSize: 14, fontWeight: bold ? '700' : '600' }]}>{value}</Text>
      </View>
      <View style={{ height: 20, backgroundColor: colors.trackSoft, borderRadius: 4 }}>{children}</View>
    </View>
  );
}

function Marker({ at, color }: { at: number; color: string }) {
  return (
    <View
      style={{
        position: 'absolute',
        left: `${Math.min(Math.max(at, 0), 100)}%`,
        marginLeft: -2,
        top: 1,
        width: 4,
        height: 18,
        borderRadius: 2,
        backgroundColor: color,
      }}
    />
  );
}

/** Centred bars for signed effects (zero in the middle), labelled with sign and value. */
export function DivergingBars({
  rows,
}: {
  rows: { key: string; label: string; sublabel?: string; value: number; valueText: string }[];
}) {
  useTheme();
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  return (
    <View style={{ gap: space.md }}>
      {rows.map((r) => {
        const w = (Math.abs(r.value) / max) * 50;
        return (
          <View key={r.key} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.body, { fontSize: 14 }]}>{r.label}</Text>
                {r.sublabel ? <Text style={[styles.muted, { fontSize: 12 }]}>{r.sublabel}</Text> : null}
              </View>
              <Text style={[styles.body, { fontSize: 14, fontWeight: '600' }]}>{r.valueText}</Text>
            </View>
            <View style={{ height: 12, justifyContent: 'center' }}>
              <View style={{ position: 'absolute', left: '50%', width: 1, top: 0, bottom: 0, backgroundColor: colors.muted }} />
              <View
                style={{
                  position: 'absolute',
                  top: 2,
                  height: 8,
                  borderRadius: 3,
                  width: `${Math.max(w, 0.8)}%`,
                  backgroundColor: r.value >= 0 ? colors.primary : colors.accent,
                  ...(r.value >= 0 ? { left: '50%' } : { right: '50%' }),
                }}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}
