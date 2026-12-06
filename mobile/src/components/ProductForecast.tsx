import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useProductForecastQuery, useRetrainMutation } from '@/api/api';
import type { ProductForecastDetail, ProductForecastItem } from '@/api/types';
import { IconBubble, WeekStrip } from '@/components/friendly';
import { Banner, Button, Card, LinkRow, Loading, Segmented, styles } from '@/components/ui';
import { TrainingStatus } from '@/components/TrainingStatus';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber, formatPct, weekdayLong } from '@/lib/format';
import { FadeIn, useCountUp } from '@/lib/motion';
import { holidayName } from '@/lib/serverText';
import { useTheme } from '@/theme';

/** Units with one decimal only for small amounts (rare items sell under one a day). */
export function formatUnits(v: number | null | undefined): string {
  if (v == null) return '–';
  return formatNumber(v, v < 10 && Math.round(v) !== v ? 1 : 0);
}

export const HAS_FORECAST = new Set(['model', 'weekday', 'share']);

/** "Next 7/14 days" card on a product page: expected units, day by day with a likely range, and how it was made. */
export function ProductForecastCard({ id }: { id: string }) {
  useTheme();
  const { t } = useI18n();
  const [horizon, setHorizon] = useState(7);
  const q = useProductForecastQuery({ id, horizon });
  const [retrain, retraining] = useRetrainMutation();
  const detail = (q.error as { data?: { detail?: unknown } } | undefined)?.data?.detail;
  const needsRetrain = typeof detail === 'string' && detail.startsWith('This model was trained before product');

  return (
    <Card title={t('pf.title', { n: horizon })}>
      <Segmented
        options={[
          { label: t('common.days7'), value: 7 },
          { label: t('common.days14'), value: 14 },
        ]}
        value={horizon}
        onChange={setHorizon}
      />
      {q.isLoading ? (
        <Loading label={t('pf.loading')} />
      ) : q.error ? (
        <View style={{ gap: space.md }}>
          <Banner tone={needsRetrain ? 'info' : 'error'}>{errorMessage(q.error)}</Banner>
          {needsRetrain ? (
            <>
              <TrainingStatus compact />
              <Button label={t('pf.retrain')} variant="secondary" loading={retraining.isLoading} onPress={() => void retrain()} />
            </>
          ) : null}
        </View>
      ) : q.data ? (
        <Body key={horizon} d={q.data} />
      ) : null}
    </Card>
  );
}

function Body({ d }: { d: ProductForecastDetail }) {
  useTheme();
  const { t } = useI18n();
  if (!HAS_FORECAST.has(d.status)) {
    return (
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
        <Feather name="info" size={16} color={colors.muted} style={{ marginTop: 2 }} />
        <Text style={[styles.body, { flex: 1 }]}>{t(`pf.none.${d.status as 'unpredictable' | 'too_new' | 'inactive'}`)}</Text>
      </View>
    );
  }
  const max = Math.max(1, ...d.forecast.map((p) => p.upper ?? p.yhat));
  return (
    <FadeIn style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon="shopping-bag" size={44} pop />
        <View style={{ flex: 1, gap: 2 }}>
          <Expect total={d.total} />
          <Change item={d} horizon={d.horizon} />
        </View>
      </View>

      <WeekStrip points={d.forecast} valueLabel={formatUnits} spoken={(v) => t('home.sold', { n: formatUnits(v) })} />

      <DayByDay>
        {d.forecast.map((p) => (
          <DayRow key={p.date} date={p.date} yhat={p.yhat} lower={p.lower} upper={p.upper} holiday={p.holiday} max={max} />
        ))}
        {d.status !== 'share' ? <Text style={[styles.muted, { fontSize: 12 }]}>{t('pf.rangeNote')}</Text> : null}
      </DayByDay>
      <Method item={d} />
    </FadeIn>
  );
}

function Expect({ total }: { total: number | null }) {
  useTheme();
  const { t } = useI18n();
  const shown = useCountUp(total, 900);
  return (
    <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>
      {t('pf.expect', { n: formatUnits(shown == null ? total : Math.round(shown * 10) / 10) })}
    </Text>
  );
}

/** The detailed list with ranges, folded away until asked for. */
function DayByDay({ children }: { children: React.ReactNode }) {
  useTheme();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: space.sm }}>
      <LinkRow label={`${t(open ? 'pf.hideDays' : 'pf.showDays')} ${open ? '▴' : '▾'}`} onPress={() => setOpen((o) => !o)} />
      {open ? <FadeIn style={{ gap: space.sm }}>{children}</FadeIn> : null}
    </View>
  );
}

export function Change({ item, horizon }: { item: ProductForecastItem; horizon: number }) {
  useTheme();
  const { t } = useI18n();
  if (item.recent_total == null) return null;
  const c = item.change_pct;
  const flat = c == null || Math.abs(c) < 5;
  const tone = flat ? colors.muted : c > 0 ? colors.success : colors.danger;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {!flat ? <Feather name={c > 0 ? 'arrow-up-right' : 'arrow-down-right'} size={14} color={tone} /> : null}
      <Text style={{ fontSize: 13, color: tone, flexShrink: 1 }}>
        {flat
          ? t('pf.sameAsRecent', { n: horizon, m: formatUnits(item.recent_total) })
          : t('pf.vsRecent', { pct: formatPct(c), n: horizon, m: formatUnits(item.recent_total) })}
      </Text>
    </View>
  );
}

function Method({ item }: { item: ProductForecastItem }) {
  useTheme();
  const { t } = useI18n();
  const pct = (v: number | null) => (v == null ? '–' : `±${Math.round(v)}%`);
  const text =
    item.status === 'model'
      ? t('pf.method.model', { err: pct(item.typical_error_pct), rule: pct(item.rule_error_pct) })
      : item.status === 'weekday'
        ? t('pf.method.weekday', { err: pct(item.typical_error_pct) })
        : t('pf.method.share');
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
      <Feather name={item.status === 'share' ? 'alert-circle' : 'check-circle'} size={14} color={colors.muted} style={{ marginTop: 2 }} />
      <Text style={[styles.muted, { fontSize: 12, lineHeight: 18, flex: 1 }]}>{text}</Text>
    </View>
  );
}

function DayRow({
  date,
  yhat,
  lower,
  upper,
  holiday,
  max,
}: {
  date: string;
  yhat: number;
  lower?: number;
  upper?: number;
  holiday: string | null;
  max: number;
}) {
  useTheme();
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%` as const;
  const hasRange = lower != null && upper != null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <View style={{ width: 96 }}>
        <Text style={{ fontSize: 13, color: colors.text, fontWeight: '500' }} numberOfLines={1}>
          {weekdayLong(date)}
        </Text>
        <Text style={{ fontSize: 11, color: holiday ? colors.accent : colors.muted }} numberOfLines={1}>
          {holiday ? holidayName(holiday) : formatDate(date, false)}
        </Text>
      </View>
      <View style={{ flex: 1, height: 12, borderRadius: radius.sm, backgroundColor: colors.trackSoft, overflow: 'hidden' }}>
        {hasRange ? (
          <View
            style={{
              position: 'absolute',
              left: pct(lower),
              width: pct(Math.max(upper - lower, 0)),
              top: 0,
              bottom: 0,
              backgroundColor: colors.primarySoft,
            }}
          />
        ) : null}
        <View style={{ width: pct(yhat), height: 4, marginTop: 4, borderRadius: 2, backgroundColor: colors.primary }} />
      </View>
      <View style={{ width: 64, alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{formatUnits(yhat)}</Text>
        {hasRange ? (
          <Text style={{ fontSize: 11, color: colors.muted }}>
            {formatUnits(lower)}–{formatUnits(upper)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
