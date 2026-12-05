import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';

import { useExplanationQuery } from '@/api/api';
import type { DayExplanation, Explanation } from '@/api/types';
import { RangeBar, Waterfall } from '@/components/explain';
import { Banner, Button, Card, Collapsible, LinkRow, Loading, Screen, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatDayDate, formatRM, weekdayLong } from '@/lib/format';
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

function Body({ e, day }: { e: Explanation; day: DayExplanation }) {
  useTheme();
  const { t } = useI18n();
  const tech =
    e.method === 'shap' ? t('day.techShap') : e.method === 'sarimax_effects' ? t('day.techSarimax') : t('day.techSimple');
  return (
    <>
      <Title subtitle={day.h === 1 ? t('day.after1') : t('day.after', { n: day.h })}>
        {weekdayLong(day.date)}, {formatDate(day.date)}
      </Title>
      {day.holiday ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -space.sm }}>
          <Feather name="calendar" size={14} color={colors.warning} />
          <Text style={{ color: colors.warning, fontSize: 14 }}>{holidayName(day.holiday)}</Text>
        </View>
      ) : null}
      {e.model.synthetic_data ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}

      <Card title={t('day.expected')}>
        <Text style={{ fontSize: 30, fontWeight: '700', color: colors.text }}>{formatRM(day.forecast)}</Text>
        <RangeBar
          forecast={day.forecast}
          lower={day.lower}
          upper={day.upper}
          lower50={day.lower_50}
          upper50={day.upper_50}
          coverage={e.interval.coverage}
          innerCoverage={e.interval.inner_coverage}
        />
        <Text style={[styles.muted, { fontSize: 12 }]}>{t('range.note')}</Text>
      </Card>

      <Card title={t('day.why')}>
        <Why e={e} day={day} />
      </Card>

      <View style={{ gap: space.xs }}>
        <LinkRow label={t('day.driversLink')} onPress={() => router.push('/drivers')} />
        <LinkRow label={t('day.accuracyLink')} onPress={() => router.push('/model')} />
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
        {day.contributions.length ? <Text style={[styles.muted, { fontSize: 12 }]}>{t('day.signs')}</Text> : null}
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
