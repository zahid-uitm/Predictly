import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useProductDetailQuery } from '@/api/api';
import type { ProductDetail } from '@/api/types';
import { DailyLineChart, WeekdayChart } from '@/components/charts';
import { ProductForecastCard } from '@/components/ProductForecast';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { t, useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';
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
  const g = d.growth_pct;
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

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        <Kpi label={t('pd.units')} value={formatNumber(k.quantity)} growth={g?.quantity} />
        <Kpi label={t('pd.sales')} value={formatRM(k.revenue)} growth={g?.revenue} />
        <Kpi label={t('pd.avgPerDay')} value={formatNumber(k.avg_daily_quantity, 1)} growth={g?.avg_daily_quantity} />
        <Kpi label={t('pd.avgPrice')} value={formatRM(k.avg_price, 2)} />
      </View>

      <Card>
        <Fact icon="award" text={k.revenue_rank ? t('pd.rank', { rank: k.revenue_rank, n: k.products_in_period ?? '–' }) : t('pd.notSold')} />
        {k.revenue_share_pct != null ? <Fact icon="pie-chart" text={t('pd.share', { pct: `${k.revenue_share_pct.toFixed(1)}%` })} /> : null}
        {k.open_days ? (
          <Fact icon="calendar" text={t('pd.soldOn', { a: k.days_sold ?? 0, b: k.open_days })} />
        ) : null}
        <Fact icon="clock" text={t('pd.firstLast', { first: formatDate(d.first_sold), last: formatDate(d.last_sold) })} />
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

function Kpi({ label, value, growth }: { label: string; value: string; growth?: number | null }) {
  useTheme();
  const up = growth != null && growth > 0;
  const down = growth != null && growth < 0;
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
        <Text style={{ fontSize: 13 }}> </Text>
      )}
    </Card>
  );
}

function Fact({ icon, text }: { icon: React.ComponentProps<typeof Feather>['name']; text: string }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Feather name={icon} size={16} color={colors.primary} />
      <Text style={[styles.body, { flex: 1 }]}>{text}</Text>
    </View>
  );
}
