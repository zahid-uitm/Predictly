import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useProductDetailQuery } from '@/api/api';
import type { ProductDetail } from '@/api/types';
import { DailyLineChart, WeekdayChart } from '@/components/charts';
import { IconBubble, InsightRow, Medal, StatRow, type Tone } from '@/components/friendly';
import { ProductForecastCard } from '@/components/ProductForecast';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { t, useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';
import { FadeIn, useCountUp } from '@/lib/motion';
import { useTheme } from '@/theme';

const PERIOD_DAYS = [30, 90, 365];

const units = (v: number) => t('home.sold', { n: formatNumber(v, v < 10 && v % 1 !== 0 ? 1 : 0) });

export default function ProductDetailScreen() {
  useTheme();
  const { t } = useI18n();
  const params = useLocalSearchParams<{ id: string; days?: string }>();
  const id = String(params.id);
  const initial = Number(params.days);
  const [days, setDays] = useState(PERIOD_DAYS.includes(initial) ? initial : 90);
  const q = useProductDetailQuery({ id, days });
  const d = q.data;

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label={t('pd.loading')} />
      ) : q.error ? (
        <Card>
          <Banner tone="error">{errorMessage(q.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : d ? (
        <Body d={d} days={days} onDays={setDays} />
      ) : null}
    </Screen>
  );
}

function Body({ d, days, onDays }: { d: ProductDetail; days: number; onDays: (v: number) => void }) {
  useTheme();
  const { t } = useI18n();
  const PERIODS = [
    { label: t('common.days30'), value: 30 },
    { label: t('common.days90'), value: 90 },
    { label: t('common.year1'), value: 365 },
  ];
  const k = d.kpis;
  const subtitle = [d.category, d.product_id, d.unit_price != null ? t('pd.price', { price: formatRM(d.unit_price, 2) }) : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Title subtitle={subtitle}>{d.product_name ?? d.product_id}</Title>
      <ProductForecastCard id={d.product_id} />
      <Segmented options={PERIODS} value={days} onChange={onDays} />
      <Text style={[styles.muted, { marginTop: -space.sm }]}>
        {formatDate(d.period.start)} – {formatDate(d.period.end)}.
        {d.previous_kpis ? ` ${t('common.compare', { days: d.period.days })}` : ''}
      </Text>

      <HowItSold d={d} />

      <Card>
        <InsightRow icon="award" tone="accent" index={0}>
          {k.revenue_rank ? t('pd.rank', { rank: k.revenue_rank, n: k.products_in_period ?? '–' }) : t('pd.notSold')}
        </InsightRow>
        {k.revenue_share_pct != null ? (
          <InsightRow icon="pie-chart" index={1}>
            {t('pd.share', { pct: `${k.revenue_share_pct.toFixed(1)}%` })}
          </InsightRow>
        ) : null}
        {k.open_days ? (
          <InsightRow icon="calendar" tone="success" index={2}>
            {t('pd.soldOn', { a: k.days_sold ?? 0, b: k.open_days })}
          </InsightRow>
        ) : null}
        <InsightRow icon="clock" tone="muted" index={3}>
          {t('pd.firstLast', { first: formatDate(d.first_sold), last: formatDate(d.last_sold) })}
        </InsightRow>
      </Card>

      <Card title={t('pd.perDay')}>
        <DailyLineChart
          label={t('pd.perDay')}
          points={d.daily.map((p) => ({ date: p.date, value: p.quantity }))}
          formatValue={units}
        />
        {d.daily.some((p) => p.quantity == null) ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>{t('pd.notPlotted')}</Text>
        ) : null}
      </Card>

      {d.weekday_profile.length > 0 ? (
        <Card title={t('pd.byWeekday')}>
          <WeekdayChart
            label={t('pd.byWeekday')}
            profile={d.weekday_profile.map((w) => ({ day: w.day, value: w.avg_quantity }))}
            formatValue={(v) => t('chart.units', { n: formatNumber(v, 1) })}
          />
          <Text style={[styles.muted, { fontSize: 12 }]}>{t('pd.weekdayNote')}</Text>
        </Card>
      ) : null}
    </>
  );
}

/** Verdict first (selling more / less / steady), then units counting up and three figures as rows. */
function HowItSold({ d }: { d: ProductDetail }) {
  useTheme();
  const { t } = useI18n();
  const k = d.kpis;
  const g = d.growth_pct;
  const change = g?.quantity;
  const [icon, tone, title]: [React.ComponentProps<typeof Feather>['name'], Tone, string] =
    change == null ? ['bar-chart-2', 'primary', t('pd.moodNone')]
      : change >= 2 ? ['trending-up', 'success', t('pd.moodUp')]
        : change <= -2 ? ['trending-down', 'warning', t('pd.moodDown')]
          : ['activity', 'primary', t('pd.moodFlat')];
  const toneColor = tone === 'success' ? colors.success : tone === 'warning' ? colors.warning : colors.primary;
  const shown = useCountUp(k.quantity, 900);
  const days = d.period.days;
  return (
    <Card key={days}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon={icon} tone={tone} size={48} pop />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: toneColor }}>{title}</Text>
          <Text style={styles.muted}>{change == null ? t('mood.subNone', { days }) : t('mood.sub', { days })}</Text>
        </View>
        {k.revenue_rank ? <Medal rank={k.revenue_rank} size={34} /> : null}
      </View>
      <FadeIn delay={150} style={{ gap: 2 }}>
        <Text style={styles.muted}>{t('pd.units')}</Text>
        <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, letterSpacing: -0.5 }}>{formatNumber(shown ?? k.quantity)}</Text>
        {change != null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Feather name={change > 0 ? 'arrow-up-right' : change < 0 ? 'arrow-down-right' : 'minus'} size={14} color={toneColor} />
            <Text style={{ fontSize: 13, color: toneColor, fontWeight: '600' }}>{t('mood.change', { pct: formatPct(change), days })}</Text>
          </View>
        ) : null}
      </FadeIn>
      <FadeIn delay={300}>
        <StatRow icon="dollar-sign" label={t('pd.sales')} value={formatRM(k.revenue)} change={g?.revenue} />
        <StatRow icon="sun" label={t('pd.avgPerDay')} value={formatNumber(k.avg_daily_quantity, 1)} change={g?.avg_daily_quantity} />
        <StatRow icon="tag" label={t('pd.avgPrice')} value={formatRM(k.avg_price, 2)} last />
      </FadeIn>
    </Card>
  );
}
