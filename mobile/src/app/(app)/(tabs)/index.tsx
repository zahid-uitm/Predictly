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
import { DayChip, Greeting, IconBubble, InsightRow, SectionHeader, StatRow, WeekStrip, type Tone } from '@/components/friendly';
import { Banner, Button, Card, LinkRow, Loading, Screen, Segmented, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { summarise } from '@/lib/forecastSummary';
import { FadeIn, useCountUp } from '@/lib/motion';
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
      <Greeting
        name={me.data?.business.name ?? t('home.title')}
        subtitle={o ? t('home.dataRange', { start: formatDate(o.data_range.start), end: formatDate(o.data_range.end) }) : undefined}
      />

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

          <SectionHeader icon="compass" title={t('home.sectionAhead')} subtitle={t('home.sectionAheadSub')} />
          <NextWeek />

          <SectionHeader icon="clock" tone="muted" title={t('home.sectionBack')} subtitle={t('home.sectionBackSub')} />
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

          <MoodCard o={o} />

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
                ranked
                rows={products.data.items.map((p) => ({
                  key: p.product_id,
                  label: p.product_name ?? p.product_id,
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
        <IconBubble icon="calendar" size={30} />
        <Text style={styles.cardTitle}>{t('home.weekTitle')}</Text>
      </View>
      {s && forecast.data ? (
        <>
          <View style={{ gap: 2 }}>
            <Text style={styles.muted}>{t('home.weekTotal')}</Text>
            <CountUp value={s.total} size={30} />
            <Text style={styles.muted}>{t('week.perDay', { avg: formatRM(s.avg) })}</Text>
          </View>
          <WeekStrip
            points={forecast.data.forecast}
            onDay={(date) => router.push({ pathname: '/day/[date]', params: { date, horizon: '7' } })}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <DayChip icon="star" tone="accent" label={t('home.weekBusiest')} day={formatDayDate(s.busiest.date)} value={formatRM(s.busiest.yhat)} />
            <DayChip icon="moon" tone="muted" label={t('home.weekQuietest')} day={formatDayDate(s.quietest.date)} value={formatRM(s.quietest.yhat)} />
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

/** A big RM figure that counts up to its value. */
function CountUp({ value, size = 28 }: { value: number | null | undefined; size?: number }) {
  useTheme();
  const shown = useCountUp(value, 900);
  return (
    <Text style={{ fontSize: size, fontWeight: '800', color: colors.text, letterSpacing: -0.5 }} numberOfLines={1} adjustsFontSizeToFit>
      {shown == null ? '–' : formatRM(shown)}
    </Text>
  );
}

/** Three or four plain sentences an owner can act on. */
function Highlights({ o, trend, products }: { o: Overview; trend?: SalesTrend; products?: Products }) {
  useTheme();
  const { t } = useI18n();
  const lines: { icon: React.ComponentProps<typeof Feather>['name']; tone: Tone; text: string }[] = [];
  const prof = trend?.weekday_profile ?? [];
  if (prof.length >= 7) {
    const best = prof.reduce((a, b) => (b.avg_net_sales > a.avg_net_sales ? b : a));
    lines.push({ icon: 'calendar', tone: 'primary', text: t('home.hlBestWeekday', { day: weekdayLong(best.day, t), value: formatRM(best.avg_net_sales) }) });
  }
  const top = products?.items[0];
  if (top) lines.push({ icon: 'award', tone: 'accent', text: t('home.hlTopProduct', { name: top.product_name ?? top.product_id, share: pct0(top.share_pct) }) });
  if (trend?.peak_day) {
    lines.push({ icon: 'star', tone: 'success', text: t('home.hlBestDay', { date: formatDayDate(trend.peak_day.date), value: formatRM(trend.peak_day.net_sales) }) });
  }
  if (lines.length === 0) return null;

  return (
    <Card title={t('home.glance')}>
      {lines.map((l, i) => (
        <InsightRow key={l.text} icon={l.icon} tone={l.tone} index={i}>
          {l.text}
        </InsightRow>
      ))}
    </Card>
  );
}

const SHORT_TO_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function weekdayLong(short: string, t: ReturnType<typeof useI18n>['t']): string {
  const i = SHORT_TO_INDEX[short];
  return i == null ? weekdayShort(short) : t(`wdl.${i}` as 'wdl.0');
}

/**
 * How the period went, in words first: a verdict with an icon (busier / quieter / steady), the total counting
 * up, then three small figures. Down is shown in amber, not red: a slow month is information, not an error.
 */
function MoodCard({ o }: { o: Overview }) {
  useTheme();
  const { t } = useI18n();
  const k: Kpis = o.kpis;
  const g = o.growth_pct;
  const change = g?.revenue;
  const [icon, tone, title]: [React.ComponentProps<typeof Feather>['name'], Tone, string] =
    change == null ? ['bar-chart-2', 'primary', t('mood.none')]
      : change >= 2 ? ['trending-up', 'success', t('mood.up')]
        : change <= -2 ? ['trending-down', 'warning', t('mood.down')]
          : ['activity', 'primary', t('mood.flat')];
  const toneColor = tone === 'success' ? colors.success : tone === 'warning' ? colors.warning : colors.primary;
  const days = o.period.days;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble key={title} icon={icon} tone={tone} size={48} pop />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: toneColor }}>{title}</Text>
          <Text style={styles.muted}>{change == null ? t('mood.subNone', { days }) : t('mood.sub', { days })}</Text>
        </View>
      </View>
      <FadeIn delay={150} style={{ gap: 2 }}>
        <Text style={styles.muted}>{t('mood.total')}</Text>
        <CountUp value={k.revenue} />
        {change != null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Feather name={change > 0 ? 'arrow-up-right' : change < 0 ? 'arrow-down-right' : 'minus'} size={14} color={toneColor} />
            <Text style={{ fontSize: 13, color: toneColor, fontWeight: '600' }}>{t('mood.change', { pct: formatPct(change), days })}</Text>
          </View>
        ) : null}
      </FadeIn>
      <FadeIn delay={300}>
        <StatRow icon="sun" label={t('kpi.avgDay')} value={formatRM(k.avg_daily_revenue)} change={g?.avg_daily_revenue} />
        <StatRow icon="shopping-bag" label={t('kpi.items')} value={formatNumber(k.quantity)} change={g?.quantity} />
        {k.transactions != null ? (
          <StatRow icon="file-text" label={t('kpi.avgBill')} value={formatRM(k.avg_order_value, 2)} change={g?.avg_order_value} last />
        ) : (
          <StatRow icon="home" label={t('kpi.daysOpen')} value={formatNumber(k.open_days)} last />
        )}
      </FadeIn>
    </Card>
  );
}
