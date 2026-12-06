import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useEvaluationQuery, useForecastQuery } from '@/api/api';
import type { Forecast, ForecastPoint } from '@/api/types';
import { DriftNotice } from '@/components/DriftNotice';
import { ForecastChart } from '@/components/ForecastChart';
import { TrainingStatus } from '@/components/TrainingStatus';
import { DayChip, DotMeter, GrowBar, IconBubble, LinkTile, TipRow, WeekStrip } from '@/components/friendly';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { summarise } from '@/lib/forecastSummary';
import { errorMessage, formatDate, formatDayDate, formatRM, pct0 } from '@/lib/format';
import { PressableScale, useCountUp } from '@/lib/motion';
import { modelName } from '@/lib/models';
import { holidayName } from '@/lib/serverText';
import { useTheme } from '@/theme';

const HORIZONS = [7, 14, 30];

export default function ForecastScreen() {
  useTheme();
  const { t } = useI18n();
  const evaluation = useEvaluationQuery();
  const maxH = evaluation.data?.max_horizon ?? 14;
  const options = HORIZONS.filter((h) => h <= maxH).map((h) => ({ label: t(`common.days${h}` as 'common.days7'), value: h }));
  const [wanted, setWanted] = useState(7);
  const horizon = Math.min(wanted, maxH);

  const forecast = useForecastQuery({ horizon }, { skip: !evaluation.data });
  const noModel =
    evaluation.error && 'status' in evaluation.error && (evaluation.error.status === 404 || evaluation.error.status === 409);

  const refreshing = (forecast.isFetching || evaluation.isFetching) && !forecast.isLoading;
  const refresh = () => {
    evaluation.refetch();
    if (evaluation.data) forecast.refetch();
  };

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} />}>
      <Title subtitle={t('fc.subtitle')}>{t('fc.title')}</Title>

      {noModel ? (
        <Card title={t('fc.noneTitle')}>
          <Text style={styles.body}>{t('fc.noneBody')}</Text>
          <TrainingStatus />
          <Button label={t('home.uploadCta')} variant="secondary" onPress={() => router.navigate('/import')} />
        </Card>
      ) : evaluation.isLoading || forecast.isLoading ? (
        <Loading label={t('fc.loading')} />
      ) : evaluation.error || forecast.error ? (
        <Card>
          <Banner tone="error">{errorMessage(evaluation.error ?? forecast.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={refresh} />
        </Card>
      ) : forecast.data ? (
        <ForecastBody f={forecast.data} options={options} horizon={horizon} onHorizon={setWanted} maxH={maxH} />
      ) : null}
    </Screen>
  );
}

function ForecastBody({
  f,
  options,
  horizon,
  onHorizon,
  maxH,
}: {
  f: Forecast;
  options: { label: string; value: number }[];
  horizon: number;
  onHorizon: (h: number) => void;
  maxH: number;
}) {
  useTheme();
  const { t } = useI18n();
  const s = summarise(f.forecast);
  const first = f.forecast[0]?.date;
  const last = f.forecast[f.forecast.length - 1]?.date;
  const tested = f.interval.test_coverage;
  const provisional = f.warnings.some((w) => w.startsWith('Some holiday dates'));

  return (
    <>
      <DriftNotice drift={f.drift} />
      {options.length > 1 ? <Segmented options={options} value={horizon} onChange={onHorizon} /> : null}
      <Text style={[styles.muted, { marginTop: -space.sm }]}>
        {t('fc.dates', { start: formatDate(first), end: formatDate(last), last: formatDate(f.model.data_end) })}
        {maxH < 30 ? ` ${t('srv.horizon', { n: maxH })}` : ''}
      </Text>

      {f.model.synthetic_data ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}

      {s ? (
        <Card key={f.horizon} style={{ borderColor: colors.primary, borderWidth: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <IconBubble icon="trending-up" size={44} pop />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.muted}>{t('fc.expectTotal', { n: f.horizon })}</Text>
              <BigRM value={s.total} />
              <Text style={styles.muted}>{t('week.perDay', { avg: formatRM(s.avg) })}</Text>
            </View>
          </View>
          <WeekStrip
            points={f.forecast}
            onDay={(date) => router.push({ pathname: '/day/[date]', params: { date, horizon: String(f.horizon) } })}
          />
          <Text style={[styles.muted, { fontSize: 12, textAlign: 'center' }]}>{t('week.tap')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <DayChip icon="star" tone="accent" label={t('fc.busiest')} day={formatDayDate(s.busiest.date)} value={formatRM(s.busiest.yhat)} />
            <DayChip icon="moon" tone="muted" label={t('fc.quietest')} day={formatDayDate(s.quietest.date)} value={formatRM(s.quietest.yhat)} />
          </View>
        </Card>
      ) : null}

      {s ? (
        <Card title={t('fc.planTitle')}>
          {s.busiestPct >= 5 ? (
            <TipRow icon="zap" tone="accent" title={t('fc.tipBusyTitle')} index={0}>
              {t('fc.tipBusy', { day: formatDayDate(s.busiest.date), pct: pct0(s.busiestPct) })}
            </TipRow>
          ) : null}
          {s.quietestPct >= 5 ? (
            <TipRow icon="coffee" tone="primary" title={t('fc.tipQuietTitle')} index={1}>
              {t('fc.tipQuiet', { day: formatDayDate(s.quietest.date), pct: pct0(s.quietestPct) })}
            </TipRow>
          ) : null}
          {s.holidays.map((p, i) => (
            <TipRow key={p.date} icon="calendar" tone="warning" title={t('fc.tipHolidayTitle')} index={2 + i}>
              {t('fc.tipHoliday', { date: formatDayDate(p.date), holiday: holidayName(p.holiday) })}
            </TipRow>
          ))}
          {provisional ? (
            <TipRow icon="info" tone="muted" index={3}>
              {t('fc.tipProvisional')}
            </TipRow>
          ) : null}
          {f.horizon > 14 ? (
            <TipRow icon="info" tone="muted" index={4}>
              {t('fc.tipLater')}
            </TipRow>
          ) : null}
        </Card>
      ) : null}

      <Card title={t('fc.chartTitle')}>
        <ForecastChart
          history={f.history}
          forecast={f.forecast}
          coverage={f.interval.coverage}
          innerCoverage={f.interval.inner_coverage ?? null}
        />
      </Card>

      {tested != null ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <IconBubble icon="shield" tone="success" size={40} />
            <Text style={[styles.cardTitle, { flex: 1 }]}>{t('fc.trustTitle')}</Text>
          </View>
          <DotMeter filled={Math.round(tested * 10)} />
          <Text style={styles.body}>{t('fc.trustBody', { n: Math.round(tested * 10) })}</Text>
        </Card>
      ) : null}

      <Card title={t('fc.dayByDay')}>
        <Text style={[styles.muted, { marginTop: -space.xs }]}>{t('fc.tapDay')}</Text>
        <View>
          {f.forecast.map((p, i) => (
            <DayRow
              key={`${f.horizon}-${p.date}`}
              p={p}
              horizon={f.horizon}
              last={i === f.forecast.length - 1}
              max={s ? s.busiest.yhat : p.yhat}
              index={i}
            />
          ))}
        </View>
      </Card>

      <Card title={t('fc.moreTitle')}>
        <LinkTile icon="target" label={t('fc.tileAccuracy')} sub={t('fc.tileAccuracySub')} onPress={() => router.push('/model')} />
        <LinkTile icon="bar-chart-2" tone="accent" label={t('fc.tileDrivers')} sub={t('fc.tileDriversSub')} onPress={() => router.push('/drivers')} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Feather name="cpu" size={14} color={colors.muted} />
          <Text style={[styles.muted, { flex: 1, fontSize: 12 }]}>{t('fc.method', { name: modelName(f.model.name) })}</Text>
        </View>
      </Card>
    </>
  );
}

/** The headline total, counting up. */
function BigRM({ value }: { value: number }) {
  useTheme();
  const shown = useCountUp(value, 900);
  return (
    <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, letterSpacing: -0.5 }} numberOfLines={1} adjustsFontSizeToFit>
      {formatRM(shown ?? value)}
    </Text>
  );
}

function DayRow({ p, horizon, last, max, index }: { p: ForecastPoint; horizon: number; last: boolean; max: number; index: number }) {
  useTheme();
  const { t } = useI18n();
  const lo = p.lower_50 ?? p.lower;
  const hi = p.upper_50 ?? p.upper;
  return (
    <PressableScale
      onPress={() => router.push({ pathname: '/day/[date]', params: { date: p.date, horizon: String(horizon) } })}
      style={{ paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, gap: 6 }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.sm }}>
        <Text style={[styles.body, { fontWeight: '500' }]}>{formatDayDate(p.date)}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text style={[styles.body, { fontWeight: '600' }]}>{formatRM(p.yhat)}</Text>
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap', flex: 1 }}>
          {p.holiday ? <Tag icon="calendar" text={holidayName(p.holiday)} /> : null}
          {p.low_confidence ? <Tag icon="alert-circle" text={t('fc.lessCertain')} /> : null}
        </View>
        <Text style={[styles.muted, { fontSize: 13 }]}>{t('fc.likely', { lo: formatRM(lo), hi: formatRM(hi) })}</Text>
      </View>
      <GrowBar pct={max > 0 ? (p.yhat / max) * 100 : 0} delay={Math.min(index, 14) * 40} height={5} color={p.yhat >= max ? colors.accent : colors.primary} />
    </PressableScale>
  );
}

function Tag({ icon, text }: { icon: React.ComponentProps<typeof Feather>['name']; text: string }) {
  useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: colors.warningSoft,
        borderRadius: radius.sm,
        paddingHorizontal: 6,
        paddingVertical: 2,
      }}
    >
      <Feather name={icon} size={12} color={colors.warning} />
      <Text style={{ fontSize: 12, color: colors.warning }}>{text}</Text>
    </View>
  );
}
