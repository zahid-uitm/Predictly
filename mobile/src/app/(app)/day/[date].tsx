import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';

import { useExplanationQuery } from '@/api/api';
import type { DayExplanation, Explanation } from '@/api/types';
import { RangeBar, Waterfall } from '@/components/explain';
import { IconBubble, LinkTile, Pill, TipRow, type Tone } from '@/components/friendly';
import { Banner, Button, Card, Collapsible, Loading, Screen, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatDayDate, formatRM, pct0, weekdayLong } from '@/lib/format';
import { FadeIn, useCountUp } from '@/lib/motion';
import { modelTechName } from '@/lib/models';
import { calendarLabel, holidayName } from '@/lib/serverText';
import { useTheme } from '@/theme';

export default function DayExplanationScreen() {
  useTheme();
  const { t } = useI18n();
  const params = useLocalSearchParams<{ date: string; horizon?: string }>();
  const date = String(params.date);
  const horizon = Math.max(Number(params.horizon) || 7, 1);
  const q = useExplanationQuery({ horizon });
  const day = q.data?.days.find((d) => d.date === date);

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label={t('day.loading')} />
      ) : q.error ? (
        <Card>
          <Banner tone="error">{errorMessage(q.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : q.data && day ? (
        <Body e={q.data} day={day} />
      ) : (
        <Card>
          <Banner tone="info">{t('day.notInForecast')}</Banner>
        </Card>
      )}
    </Screen>
  );
}

type Kind = { label: string; icon: React.ComponentProps<typeof Feather>['name']; tone: Tone; tip: string; vs: string };

/** Busy / quiet / normal compared with the average day of this forecast (8% either way counts). */
function kindOf(day: DayExplanation, days: DayExplanation[], t: ReturnType<typeof useI18n>['t']): Kind {
  const avg = days.reduce((s, d) => s + d.forecast, 0) / Math.max(days.length, 1);
  const pct = avg > 0 ? ((day.forecast - avg) / avg) * 100 : 0;
  if (pct >= 8) return { label: t('day.kindBusy'), icon: 'zap', tone: 'accent', tip: t('day.tipBusy'), vs: t('day.vsAvgHigh', { pct: pct0(pct) }) };
  if (pct <= -8) return { label: t('day.kindQuiet'), icon: 'coffee', tone: 'primary', tip: t('day.tipQuiet'), vs: t('day.vsAvgLow', { pct: pct0(-pct) }) };
  return { label: t('day.kindNormal'), icon: 'sun', tone: 'success', tip: t('day.tipNormal'), vs: t('day.vsAvgSame') };
}

function Body({ e, day }: { e: Explanation; day: DayExplanation }) {
  useTheme();
  const { t } = useI18n();
  const tech =
    e.method === 'shap' ? t('day.techShap') : e.method === 'sarimax_effects' ? t('day.techSarimax') : t('day.techSimple');
  const kind = kindOf(day, e.days, t);
  const kindColor = kind.tone === 'accent' ? colors.accent : kind.tone === 'success' ? colors.success : colors.primary;
  const shown = useCountUp(day.forecast, 900);
  const lo = day.lower_50 ?? day.lower;
  const hi = day.upper_50 ?? day.upper;
  return (
    <>
      <FadeIn style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon="calendar" size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>
            {weekdayLong(day.date)}, {formatDate(day.date, false)}
          </Text>
          <Text style={styles.muted}>{day.h === 1 ? t('day.after1') : t('day.after', { n: day.h })}</Text>
        </View>
      </FadeIn>
      {day.holiday ? (
        <View style={{ flexDirection: 'row', marginTop: -space.sm }}>
          <Pill text={holidayName(day.holiday)} tone="warning" icon="calendar" />
        </View>
      ) : null}
      {e.model.synthetic_data ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}

      <Card style={{ borderColor: kindColor, borderWidth: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <IconBubble icon={kind.icon} tone={kind.tone} size={48} pop />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: kindColor }}>{kind.label}</Text>
            <Text style={styles.muted}>{kind.vs}</Text>
          </View>
        </View>
        <FadeIn delay={150} style={{ gap: 2 }}>
          <Text style={styles.muted}>{t('day.expected')}</Text>
          <Text style={{ fontSize: 32, fontWeight: '800', color: colors.text, letterSpacing: -0.5 }}>{formatRM(shown ?? day.forecast)}</Text>
          <Text style={styles.body}>{t('day.rangePlain', { lo: formatRM(lo), hi: formatRM(hi) })}</Text>
        </FadeIn>
        <FadeIn delay={300}>
          <RangeBar
            forecast={day.forecast}
            lower={day.lower}
            upper={day.upper}
            lower50={day.lower_50}
            upper50={day.upper_50}
            coverage={e.interval.coverage}
            innerCoverage={e.interval.inner_coverage}
          />
        </FadeIn>
        <Text style={[styles.muted, { fontSize: 12 }]}>{t('range.note')}</Text>
      </Card>

      <Card title={t('day.planTitle')}>
        <TipRow icon={kind.icon} tone={kind.tone} title={kind.label} index={0}>
          {kind.tip}
        </TipRow>
        {day.holiday ? (
          <TipRow icon="calendar" tone="warning" title={t('fc.tipHolidayTitle')} index={1}>
            {t('day.tipHoliday', { holiday: holidayName(day.holiday) })}
          </TipRow>
        ) : null}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <IconBubble icon="help-circle" size={36} />
          <Text style={[styles.cardTitle, { flex: 1 }]}>{t('day.why')}</Text>
        </View>
        <Why e={e} day={day} />
      </Card>

      <View style={{ gap: space.sm }}>
        <LinkTile icon="bar-chart-2" tone="accent" label={t('fc.tileDrivers')} sub={t('fc.tileDriversSub')} onPress={() => router.push('/drivers')} />
        <LinkTile icon="target" label={t('fc.tileAccuracy')} sub={t('fc.tileAccuracySub')} onPress={() => router.push('/model')} />
      </View>

      <Collapsible title={t('common.technical')} hint={t('common.technicalHint')}>
        <Text style={styles.muted}>{t('day.techMethod', { name: modelTechName(e.model.name) })}</Text>
        <Text style={styles.muted}>{tech}</Text>
      </Collapsible>
    </>
  );
}

function Why({ e, day }: { e: Explanation; day: DayExplanation }) {
  useTheme();
  const { t } = useI18n();
  if ((e.method === 'shap' || e.method === 'sarimax_effects') && day.base) {
    const effects = Object.entries(day.calendar_effects_pct ?? {});
    const shap = e.method === 'shap';
    return (
      <View style={{ gap: space.md }}>
        <Text style={styles.muted}>{shap ? t('day.whyShap') : t('day.whySarimax')}</Text>
        <Waterfall
          base={day.base.value}
          baseLabel={shap ? t('day.baseShap') : t('day.baseSarimax')}
          contributions={day.contributions}
          total={day.yhat}
        />
        {day.contributions.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Pill icon="arrow-up-right" tone="primary" text={t('day.raises')} />
            <Pill icon="arrow-down-right" tone="accent" text={t('day.lowers')} />
          </View>
        ) : null}
        {shap && day.base.level_28d != null ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>{t('day.recentLevel', { value: formatRM(day.base.level_28d) })}</Text>
        ) : null}
        {!shap ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {effects.length
              ? t('day.calendar', {
                  list: effects.map(([k, v]) => `${calendarLabel(k)} ${v > 0 ? '+' : ''}${v}%`).join(', '),
                })
              : t('day.noCalendar')}
          </Text>
        ) : null}
        {day.clipped ? <Text style={[styles.muted, { fontSize: 12 }]}>{t('day.clipped')}</Text> : null}
      </View>
    );
  }
  if (day.sources && day.sources.length) {
    return (
      <View style={{ gap: space.sm }}>
        <Text style={styles.body}>{e.method === 'seasonal_naive' ? t('day.whyNaive') : t('day.whyAverage')}</Text>
        {day.sources.map((s) => (
          <View key={s.date} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={styles.body}>{formatDayDate(s.date)}</Text>
            <Text style={[styles.body, { fontWeight: '600' }]}>{formatRM(s.value)}</Text>
          </View>
        ))}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingTop: space.sm,
          }}
        >
          <Text style={[styles.body, { fontWeight: '700' }]}>{day.sources.length > 1 ? t('day.average') : t('day.result')}</Text>
          <Text style={[styles.body, { fontWeight: '700' }]}>{formatRM(day.yhat)}</Text>
        </View>
        <Text style={[styles.muted, { fontSize: 12 }]}>{t('day.simpleNote')}</Text>
      </View>
    );
  }
  return <Text style={styles.muted}>{t('day.whyNone')}</Text>;
}
