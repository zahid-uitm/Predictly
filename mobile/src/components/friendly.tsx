import Feather from '@expo/vector-icons/Feather';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Text, View } from 'react-native';

import { styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate, formatDayDate, formatRM, weekdayIndex } from '@/lib/format';
import { FadeIn, PressableScale, useGrow, useReducedMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];
export type Tone = 'primary' | 'success' | 'warning' | 'accent' | 'muted';

function toneColors(tone: Tone): { fg: string; bg: string } {
  return {
    primary: { fg: colors.primary, bg: colors.primarySoft },
    success: { fg: colors.success, bg: colors.successSoft },
    warning: { fg: colors.warning, bg: colors.warningSoft },
    accent: { fg: colors.accent, bg: colors.warningSoft },
    muted: { fg: colors.muted, bg: colors.trackSoft },
  }[tone];
}

/** A round, softly coloured icon; `pop` springs it in once. */
export function IconBubble({ icon, tone = 'primary', size = 36, pop = false }: { icon: IconName; tone?: Tone; size?: number; pop?: boolean }) {
  useTheme();
  const reduced = useReducedMotion();
  const scale = useState(() => new Animated.Value(pop ? 0.4 : 1))[0];
  useEffect(() => {
    if (!pop) return;
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const a = Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 8, bounciness: 14, delay: 150 });
    a.start();
    return () => a.stop();
  }, [pop, reduced, scale]);
  const c = toneColors(tone);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: c.bg,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale }],
      }}
    >
      <Feather name={icon} size={Math.round(size * 0.48)} color={c.fg} />
    </Animated.View>
  );
}

/** A horizontal bar that grows to `pct` (0–100) when first shown. */
export function GrowBar({ pct, color, delay = 0, height = 6 }: { pct: number; color?: string; delay?: number; height?: number }) {
  useTheme();
  const g = useGrow(delay);
  const to = Math.max(0, Math.min(100, pct));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: colors.track, overflow: 'hidden' }}>
      <Animated.View
        style={{
          height,
          borderRadius: height / 2,
          backgroundColor: color ?? colors.primary,
          width: g.interpolate({ inputRange: [0, 1], outputRange: ['0%', `${Math.max(to, 1)}%`] }),
        }}
      />
    </View>
  );
}

/** "Selamat pagi" with a sun / moon that suits the time of day. */
export function Greeting({ name, subtitle }: { name: string; subtitle?: string }) {
  useTheme();
  const { t } = useI18n();
  const [hour] = useState(() => new Date().getHours());
  const [key, icon, tone]: ['greet.morning' | 'greet.afternoon' | 'greet.evening' | 'greet.night', IconName, Tone] =
    hour < 12 ? ['greet.morning', 'sunrise', 'accent'] : hour < 15 ? ['greet.afternoon', 'sun', 'accent']
      : hour < 19 ? ['greet.evening', 'sunset', 'accent'] : ['greet.night', 'moon', 'primary'];
  return (
    <FadeIn style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <IconBubble icon={icon} tone={tone} size={26} pop />
        <Text style={[styles.muted, { fontSize: 15 }]}>{t(key)}</Text>
      </View>
      <Text style={styles.title}>{name}</Text>
      {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
    </FadeIn>
  );
}

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * The coming days as a row of bars that grow in one after another. The busiest day is starred and the
 * quietest marked, so the week reads at a glance; tap a day for its details.
 */
type StripPoint = { date: string; yhat: number; holiday: string | null };

export function WeekStrip({
  points,
  onDay,
  valueLabel = short,
  spoken = formatRM,
}: {
  points: StripPoint[];
  onDay?: (date: string) => void;
  /** Label above each bar (RM by default, "6.4k"). */
  valueLabel?: (v: number) => string;
  /** Value as read out by a screen reader. */
  spoken?: (v: number) => string;
}) {
  useTheme();
  const { t } = useI18n();
  if (points.length === 0) return null;
  const max = Math.max(...points.map((p) => p.yhat), 1);
  let busiest = points[0];
  let quietest = points[0];
  for (const p of points) {
    if (p.yhat > busiest.yhat) busiest = p;
    if (p.yhat < quietest.yhat) quietest = p;
  }
  const compact = points.length > 14;
  return (
    <View style={{ gap: space.xs }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: compact ? 2 : space.xs }}>
      {points.map((p, i) => {
        const kind = p === busiest ? 'busy' : p === quietest ? 'quiet' : 'normal';
        const label = compact ? '' : t(`wd.${SHORT[weekdayIndex(p.date)]}`);
        return (
          <DayColumn
            key={p.date}
            p={p}
            share={p.yhat / max}
            kind={kind}
            delay={i * (compact ? 18 : 70)}
            label={label}
            compact={compact}
            valueLabel={valueLabel}
            onPress={onDay ? () => onDay(p.date) : undefined}
            a11y={t('week.a11y', { day: formatDayDate(p.date), value: spoken(p.yhat) })}
          />
        );
      })}
    </View>
    {compact ? (
      // Thirty narrow bars: the first and last date say which days they cover.
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{formatDate(points[0].date, false)}</Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>{formatDate(points[points.length - 1].date, false)}</Text>
      </View>
    ) : null}
    </View>
  );
}

const BAR_H = 96;

/** 6426 -> "6.4k" (the card already says these are RM). */
function short(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Math.round(v));
}

function DayColumn({
  p,
  share,
  kind,
  delay,
  label,
  compact,
  valueLabel,
  onPress,
  a11y,
}: {
  p: StripPoint;
  share: number;
  kind: 'busy' | 'quiet' | 'normal';
  delay: number;
  label: string;
  compact: boolean;
  valueLabel: (v: number) => string;
  onPress?: () => void;
  a11y: string;
}) {
  useTheme();
  const g = useGrow(delay, 700);
  const color = kind === 'busy' ? colors.accent : kind === 'quiet' ? colors.barMuted : colors.primary;
  const day = Number(p.date.slice(8, 10));
  return (
    <PressableScale onPress={onPress} accessibilityLabel={a11y} containerStyle={{ flex: 1 }} style={{ alignItems: 'center', gap: 4 }}>
      <View style={{ height: 16, justifyContent: 'flex-end' }}>
        {kind === 'busy' ? (
          <Feather name="star" size={compact ? 10 : 14} color={colors.accent} />
        ) : kind === 'quiet' ? (
          <Feather name="moon" size={compact ? 10 : 13} color={colors.barMuted} />
        ) : p.holiday ? (
          <Feather name="calendar" size={compact ? 9 : 12} color={colors.warning} />
        ) : null}
      </View>
      {!compact ? (
        <Animated.Text style={{ fontSize: 11, fontWeight: kind === 'normal' ? '500' : '700', color: kind === 'busy' ? colors.accent : colors.muted, opacity: g }} numberOfLines={1}>
          {valueLabel(p.yhat)}
        </Animated.Text>
      ) : null}
      <View style={{ height: BAR_H, width: '100%', justifyContent: 'flex-end', alignItems: 'center' }}>
        <Animated.View
          style={{
            width: compact ? '100%' : '72%',
            maxWidth: 30,
            borderRadius: compact ? 2 : 6,
            backgroundColor: color,
            height: g.interpolate({ inputRange: [0, 1], outputRange: [0, Math.max(share * BAR_H, 4)] }),
          }}
        />
      </View>
      {!compact ? (
        <>
          <Text style={{ fontSize: 12, color: kind === 'busy' ? colors.accent : colors.text, fontWeight: '600' }} numberOfLines={1}>
            {label}
          </Text>
          <Text style={{ fontSize: 11, color: colors.muted }}>{day}</Text>
        </>
      ) : null}
    </PressableScale>
  );
}

/** A small legend chip under the week strip: "★ Busiest · Sat 13 Dec · RM 6,426". */
export function DayChip({ icon, tone, label, day, value }: { icon: IconName; tone: Tone; label: string; day: string; value: string }) {
  useTheme();
  const c = toneColors(tone);
  return (
    <View
      style={{
        flexGrow: 1,
        flexBasis: 140,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        backgroundColor: c.bg,
        borderRadius: radius.md,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
      }}
    >
      <Feather name={icon} size={16} color={c.fg} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 12, color: c.fg, fontWeight: '600' }}>{label}</Text>
        <Text style={{ fontSize: 14, color: colors.text, fontWeight: '600' }} numberOfLines={1}>
          {day}
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>{value}</Text>
      </View>
    </View>
  );
}

/** One plain sentence with an icon, sliding in after the one before. */
export function InsightRow({ icon, tone = 'primary', index = 0, children }: { icon: IconName; tone?: Tone; index?: number; children: ReactNode }) {
  useTheme();
  return (
    <FadeIn delay={120 + index * 110} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <IconBubble icon={icon} tone={tone} size={34} />
      <Text style={[styles.body, { flex: 1 }]}>{children}</Text>
    </FadeIn>
  );
}

/** One figure as a row: icon, label, value and its change ("Items sold   20,719  ↘ 9.9%"). */
export function StatRow({ icon, label, value, change, last = false }: { icon: IconName; label: string; value: string; change?: number | null; last?: boolean }) {
  useTheme();
  const up = change != null && change > 0;
  const down = change != null && change < 0;
  const tone = up ? colors.success : down ? colors.warning : colors.muted;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
      }}
    >
      <IconBubble icon={icon} tone="muted" size={30} />
      <Text style={[styles.body, { flex: 1 }]}>{label}</Text>
      <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{value}</Text>
      <View style={{ width: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 }}>
        {change != null ? (
          <>
            <Feather name={up ? 'arrow-up-right' : down ? 'arrow-down-right' : 'minus'} size={13} color={tone} />
            <Text style={{ fontSize: 13, color: tone, fontWeight: '600' }}>{`${Math.abs(change).toFixed(1)}%`}</Text>
          </>
        ) : null}
      </View>
    </View>
  );
}

/** A tip card row: coloured icon, a bold headline and one sentence. */
export function TipRow({ icon, tone, title, children, index = 0 }: { icon: IconName; tone: Tone; title?: string; children: ReactNode; index?: number }) {
  useTheme();
  const c = toneColors(tone);
  return (
    <FadeIn
      delay={100 + index * 110}
      style={{ flexDirection: 'row', gap: space.md, backgroundColor: c.bg, borderRadius: radius.md, padding: space.md, alignItems: 'flex-start' }}
    >
      <Feather name={icon} size={20} color={c.fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text style={{ fontSize: 15, fontWeight: '700', color: c.fg }}>{title}</Text> : null}
        <Text style={styles.body}>{children}</Text>
      </View>
    </FadeIn>
  );
}

/** A small rounded label: "↗ 12%", "new", "steady". */
export function Pill({ text, tone = 'muted', icon }: { text: string; tone?: Tone; icon?: IconName }) {
  useTheme();
  const c = toneColors(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: c.bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      {icon ? <Feather name={icon} size={12} color={c.fg} /> : null}
      <Text style={{ fontSize: 12, fontWeight: '600', color: c.fg }}>{text}</Text>
    </View>
  );
}

/** Change against before as a pill; small changes (under `flat` %) read as steady. Down is amber, not red. */
export function ChangePill({ change, flat = 0, steadyText }: { change: number | null | undefined; flat?: number; steadyText?: string }) {
  if (change == null) return null;
  if (Math.abs(change) < flat || change === 0) return <Pill text={steadyText ?? '0%'} icon="minus" />;
  const up = change > 0;
  return <Pill text={`${Math.abs(change).toFixed(Math.abs(change) >= 10 ? 0 : 1)}%`} tone={up ? 'success' : 'warning'} icon={up ? 'arrow-up-right' : 'arrow-down-right'} />;
}

const MEDALS = ['#D4A017', '#A2ABB0', '#B8733E'];

/** Rank in a circle: gold, silver and bronze for the top three. */
export function Medal({ rank, size = 26 }: { rank: number; size?: number }) {
  useTheme();
  const medal = rank >= 1 && rank <= 3;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: medal ? MEDALS[rank - 1] : colors.track,
      }}
    >
      <Text style={{ fontSize: Math.round(size * 0.48), fontWeight: '800', color: medal ? '#FFFFFF' : colors.muted }}>{rank}</Text>
    </View>
  );
}

/** Choices as rounded chips with icons (friendlier than a segmented bar for sorting). */
export function ChipChoice<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T; icon: IconName }[];
  value: T;
  onChange: (v: T) => void;
}) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <PressableScale
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityLabel={o.label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: space.md,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: on ? colors.primary : colors.trackSoft,
              borderWidth: 1,
              borderColor: on ? colors.primary : colors.border,
            }}
          >
            <Feather name={o.icon} size={14} color={on ? colors.onPrimary : colors.muted} />
            <Text style={{ fontSize: 14, fontWeight: on ? '700' : '500', color: on ? colors.onPrimary : colors.text }}>{o.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** A heading that splits a long screen into parts ("Coming up", "How you did"), with an icon and one line. */
export function SectionHeader({ icon, title, subtitle, tone = 'primary' }: { icon: IconName; title: string; subtitle?: string; tone?: Tone }) {
  useTheme();
  return (
    <FadeIn style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm }}>
      <IconBubble icon={icon} tone={tone} size={38} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 20, fontWeight: '800', color: colors.text }} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
      </View>
    </FadeIn>
  );
}

/** "8 in 10" as ten dots that fill one after another: easier to grasp than "82%". */
export function DotMeter({ filled, total = 10, tone = 'success' }: { filled: number; total?: number; tone?: Tone }) {
  useTheme();
  const c = toneColors(tone);
  return (
    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }} accessible accessibilityLabel={`${filled} / ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <Dot key={i} on={i < filled} color={c.fg} delay={150 + i * 70} />
      ))}
    </View>
  );
}

function Dot({ on, color, delay }: { on: boolean; color: string; delay: number }) {
  useTheme();
  const g = useGrow(delay, 350);
  return (
    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.track, alignItems: 'center', justifyContent: 'center' }}>
      {on ? (
        <Animated.View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: color, transform: [{ scale: g }] }} />
      ) : null}
    </View>
  );
}

/** A tappable row that opens another screen: icon, label, arrow. */
export function LinkTile({ icon, label, sub, onPress, tone = 'primary' }: { icon: IconName; label: string; sub?: string; onPress: () => void; tone?: Tone }) {
  useTheme();
  return (
    <PressableScale
      accessibilityRole="link"
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        backgroundColor: colors.trackSoft,
        borderRadius: radius.md,
        padding: space.md,
      }}
    >
      <IconBubble icon={icon} tone={tone} size={36} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.body, { fontWeight: '600' }]}>{label}</Text>
        {sub ? <Text style={[styles.muted, { fontSize: 12 }]}>{sub}</Text> : null}
      </View>
      <Feather name="chevron-right" size={18} color={colors.muted} />
    </PressableScale>
  );
}
