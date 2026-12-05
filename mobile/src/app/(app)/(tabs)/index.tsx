import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import {
  useDatasetsQuery,
  useForecastQuery,
  useLoadDemoMutation,
  useMeQuery,
  useOverviewQuery,
  useProductsQuery,
  useSalesTrendQuery,
} from '@/api/api';
import type { Kpis, Overview, Products, SalesTrend } from '@/api/types';
import { DailyLineChart, ShareBars, WeekdayChart } from '@/components/charts';
import { DriftNotice } from '@/components/DriftNotice';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Bullet, Button, Card, Figure, LinkRow, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { summarise } from '@/lib/forecastSummary';
import { useCountUp } from '@/lib/motion';
import { errorMessage, formatDate, formatDayDate, formatNumber, formatPct, formatRM, pct0 } from '@/lib/format';
import { weekdayShort } from '@/lib/serverText';
import { useTheme } from '@/theme';

export default function HomeScreen() {
  useTheme();
  const { t } = useI18n();
  const [days, setDays] = useState(30);
  const me = useMeQuery();
  const datasets = useDatasetsQuery();
  const overview = useOverviewQuery({ days });
  const noData = overview.error && 'status' in overview.error && overview.error.status === 404;
  const trend = useSalesTrendQuery({ days }, { skip: Boolean(noData) });
  const products = useProductsQuery({ days, limit: 5 }, { skip: Boolean(noData) });

  const refreshing = overview.isFetching && !overview.isLoading;
  const refresh = () => {
    overview.refetch();
    datasets.refetch();
    if (!noData) {
      trend.refetch();
      products.refetch();
    }
  };

  const o = overview.data;
  const isSynthetic = datasets.data?.[0]?.is_synthetic;

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} />}>
      <Title subtitle={o ? t('home.dataRange', { start: formatDate(o.data_range.start), end: formatDate(o.data_range.end) }) : undefined}>
        {me.data?.business.name ?? t('home.title')}
      </Title>

      {noData ? (
        <Welcome />
      ) : overview.isLoading ? (
        <Loading label={t('home.loading')} />
      ) : overview.error ? (
        <Card>
          <Banner tone="error">{errorMessage(overview.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={refresh} />
        </Card>
      ) : o ? (
        <>
          {isSynthetic ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}

          <NextWeek />

          <Segmented
            options={[
              { label: t('common.days7'), value: 7 },
              { label: t('common.days30'), value: 30 },
              { label: t('common.days90'), value: 90 },
            ]}
            value={days}
            onChange={setDays}
          />
          <Text style={[styles.muted, { marginTop: -space.sm }]}>
            {t('home.period', { start: formatDate(o.period.start), end: formatDate(o.period.end) })}
            {o.previous_kpis ? ` ${t('common.compare', { days: o.period.days })}` : ''}
          </Text>

          <KpiGrid o={o} />

          <Highlights o={o} trend={trend.data} products={products.data} />

          <Card title={t('home.dailySales')}>
            <DailyLineChart points={o.daily.map((d) => ({ date: d.date, value: d.net_sales }))} label={t('home.dailySales')} />
            {o.daily.some((d) => d.net_sales == null) ? (
              <Text style={[styles.muted, { fontSize: 12 }]}>{t('home.closedDays')}</Text>
            ) : null}
          </Card>

          {trend.data && trend.data.weekday_profile.length > 0 ? (
            <Card title={t('home.byWeekday')}>
              <WeekdayChart
                profile={trend.data.weekday_profile.map((w) => ({ day: w.day, value: w.avg_net_sales }))}
                label={t('home.byWeekday')}
              />
            </Card>
          ) : null}

          {products.data && products.data.items.length > 0 ? (
            <Card title={t('home.topProducts')}>
              <ShareBars
                rows={products.data.items.map((p) => ({
                  key: p.product_id,
                  label: `${p.rank}. ${p.product_name ?? p.product_id}`,
                  sublabel: (
                    <>
                      {t('home.sold', { n: formatNumber(p.quantity) })}
                      {p.category ? ` · ${p.category}` : ''}
                      {p.growth_pct != null ? ` · ${t('home.vsBefore', { pct: formatPct(p.growth_pct) })}` : ''}
                    </>
                  ),
                  value: formatRM(p.revenue),
                  share: p.share_pct,
                  onPress: () => router.push({ pathname: '/product/[id]', params: { id: p.product_id, days: String(days) } }),
                }))}
              />
              <Text style={[styles.muted, { fontSize: 12 }]}>{t('home.topProductsOf', { n: products.data.total_products })}</Text>
            </Card>
          ) : null}

          {trend.data && trend.data.categories.length > 0 ? (
            <Card title={t('home.byCategory')}>
              <ShareBars
                rows={trend.data.categories.map((c) => ({
                  key: c.category,
                  label: c.category,
                  value: formatRM(c.revenue),
                  share: c.share_pct,
                }))}
              />
            </Card>
          ) : null}

          <LinkRow label={t('home.howItWorks')} onPress={() => router.push('/help')} />
        </>
      ) : null}
    </Screen>
  );
}

/** First-time view: what Predictly does and how to start, in three steps. */
function Welcome() {
  useTheme();
  const { t } = useI18n();
  const [loadDemo, demo] = useLoadDemoMutation();
  const steps = [
    { icon: 'upload' as const, title: t('home.step1Title'), body: t('home.step1') },
    { icon: 'cpu' as const, title: t('home.step2Title'), body: t('home.step2') },
    { icon: 'trending-up' as const, title: t('home.step3Title'), body: t('home.step3') },
  ];
  return (
    <>
      <Card title={t('home.welcomeTitle')}>
        <Text style={styles.body}>{t('home.welcomeIntro')}</Text>
        <View style={{ gap: space.lg, marginTop: space.xs }}>
          {steps.map((s, i) => (
            <View key={s.title} style={{ flexDirection: 'row', gap: space.md }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 16 }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                  <Feather name={s.icon} size={15} color={colors.primary} />
                  <Text style={[styles.body, { fontWeight: '600' }]}>{s.title}</Text>
                </View>
                <Text style={styles.muted}>{s.body}</Text>
              </View>
            </View>
          ))}
        </View>
        <Button label={t('home.uploadCta')} onPress={() => router.navigate('/import')} />
        <Button label={t('home.demoCta')} variant="secondary" onPress={() => void loadDemo()} loading={demo.isLoading} />
        {demo.error ? <Banner tone="error">{errorMessage(demo.error)}</Banner> : null}
      </Card>
      <LinkRow label={t('home.howItWorks')} onPress={() => router.push('/help')} />
    </>
  );
}

/** The most useful thing for planning: what the coming week looks like. */
function NextWeek() {
  useTheme();
  const { t } = useI18n();
  const forecast = useForecastQuery({ horizon: 7 });
  const s = forecast.data ? summarise(forecast.data.forecast) : null;

  return (
    <>
    <DriftNotice drift={forecast.data?.drift} />
    <Card style={{ borderColor: colors.primary, borderWidth: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Feather name="trending-up" size={18} color={colors.primary} />
        <Text style={styles.cardTitle}>{t('home.weekTitle')}</Text>
      </View>
      {s ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
            <CountUpFigure label={t('home.weekTotal')} value={s.total} />
            <Figure label={t('home.weekBusiest')} value={formatDayDate(s.busiest.date)} small sub={formatRM(s.busiest.yhat)} />
            <Figure label={t('home.weekQuietest')} value={formatDayDate(s.quietest.date)} small sub={formatRM(s.quietest.yhat)} />
          </View>
          <LinkRow label={t('home.weekSee')} onPress={() => router.navigate('/forecast')} />
        </>
      ) : forecast.isLoading ? (
        <Loading />
      ) : (
        <>
          <Text style={styles.muted}>{t('home.weekPreparing')}</Text>
          <TrainingStatus compact />
        </>
      )}
    </Card>
    </>
  );
}

function CountUpFigure({ label, value }: { label: string; value: number }) {
  const shown = useCountUp(value);
  return <Figure label={label} value={formatRM(shown)} />;
}

/** Three or four plain sentences an owner can act on. */
function Highlights({ o, trend, products }: { o: Overview; trend?: SalesTrend; products?: Products }) {
  useTheme();
  const { t } = useI18n();
  const lines: string[] = [];
  const g = o.growth_pct?.avg_daily_revenue;
  if (g != null) {
    if (g >= 2) lines.push(t('home.hlUp', { pct: pct0(g), days: o.period.days }));
    else if (g <= -2) lines.push(t('home.hlDown', { pct: pct0(g), days: o.period.days }));
    else lines.push(t('home.hlFlat', { days: o.period.days }));
  }
  const prof = trend?.weekday_profile ?? [];
  if (prof.length >= 7) {
    const best = prof.reduce((a, b) => (b.avg_net_sales > a.avg_net_sales ? b : a));
    lines.push(t('home.hlBestWeekday', { day: weekdayLong(best.day, t), value: formatRM(best.avg_net_sales) }));
  }
  const top = products?.items[0];
  if (top) lines.push(t('home.hlTopProduct', { name: top.product_name ?? top.product_id, share: pct0(top.share_pct) }));
  if (trend?.peak_day) lines.push(t('home.hlBestDay', { date: formatDayDate(trend.peak_day.date), value: formatRM(trend.peak_day.net_sales) }));
  if (lines.length === 0) return null;

  return (
    <View style={{ backgroundColor: colors.primarySoft, borderRadius: radius.lg, padding: space.lg, gap: space.sm }}>
      <Text style={styles.cardTitle}>{t('home.glance')}</Text>
      {lines.map((l) => (
        <Bullet key={l}>{l}</Bullet>
      ))}
    </View>
  );
}

const SHORT_TO_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function weekdayLong(short: string, t: ReturnType<typeof useI18n>['t']): string {
  const i = SHORT_TO_INDEX[short];
  return i == null ? weekdayShort(short) : t(`wdl.${i}` as 'wdl.0');
}

type KpiDef = { label: string; num: number | null | undefined; fmt: (v: number) => string; growth: number | null | undefined };

function KpiGrid({ o }: { o: Overview }) {
  const { t } = useI18n();
  const k: Kpis = o.kpis;
  const g = o.growth_pct;
  const items: KpiDef[] = [
    { label: t('kpi.sales'), num: k.revenue, fmt: (v) => formatRM(v), growth: g?.revenue },
    { label: t('kpi.avgDay'), num: k.avg_daily_revenue, fmt: (v) => formatRM(v), growth: g?.avg_daily_revenue },
    { label: t('kpi.items'), num: k.quantity, fmt: (v) => formatNumber(v), growth: g?.quantity },
    k.transactions != null
      ? { label: t('kpi.avgBill'), num: k.avg_order_value, fmt: (v) => formatRM(v, 2), growth: g?.avg_order_value }
      : { label: t('kpi.daysOpen'), num: k.open_days, fmt: (v) => formatNumber(v), growth: null },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
      {items.map((it) => (
        <KpiCard key={it.label} {...it} />
      ))}
    </View>
  );
}

function KpiCard({ label, num, fmt, growth }: KpiDef) {
  const shown = useCountUp(num);
  const value = shown == null ? '–' : fmt(shown);
  useTheme();
  const up = growth != null && growth > 0;
  const down = growth != null && growth < 0;
  // Direction is carried by the arrow and the sign, not by colour alone.
  const tone = up ? colors.success : down ? colors.danger : colors.muted;
  return (
    <Card style={{ flexGrow: 1, flexBasis: '45%', minWidth: 150, gap: space.xs }}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {growth != null ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Feather name={up ? 'arrow-up-right' : down ? 'arrow-down-right' : 'minus'} size={14} color={tone} />
          <Text style={{ fontSize: 13, color: tone, fontWeight: '500' }}>{formatPct(growth)}</Text>
        </View>
      ) : (
        <Text style={{ fontSize: 13, color: colors.muted }}> </Text>
      )}
    </Card>
  );
}
