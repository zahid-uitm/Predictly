import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useDatasetsQuery, useMeQuery, useOverviewQuery, useProductsQuery, useSalesTrendQuery } from '@/api/api';
import type { Kpis, Overview } from '@/api/types';
import { DailyLineChart, ShareBars, WeekdayChart } from '@/components/charts';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';

const PERIODS = [
  { label: '7 days', value: 7 },
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
];

export default function DashboardScreen() {
  const [days, setDays] = useState(30);
  const me = useMeQuery();
  const datasets = useDatasetsQuery();
  const overview = useOverviewQuery({ days });
  const trend = useSalesTrendQuery({ days });
  const products = useProductsQuery({ days, limit: 5 });

  const refreshing = overview.isFetching && !overview.isLoading;
  const refresh = () => {
    overview.refetch();
    trend.refetch();
    products.refetch();
    datasets.refetch();
  };

  const noData = overview.error && 'status' in overview.error && overview.error.status === 404;
  const o = overview.data;
  const isSynthetic = datasets.data?.[0]?.is_synthetic;

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} />}>
      <Title subtitle={o ? `Data from ${formatDate(o.data_range.start)} to ${formatDate(o.data_range.end)}` : undefined}>
        {me.data?.business.name ?? 'Dashboard'}
      </Title>

      {noData ? (
        <Card title="No sales data yet">
          <Text style={styles.muted}>
            Import a CSV export from your POS, or load the demo cafe data, to see your dashboard.
          </Text>
          <Button label="Import sales data" onPress={() => router.navigate('/import')} />
        </Card>
      ) : overview.isLoading ? (
        <Loading label="Loading your sales…" />
      ) : overview.error ? (
        <Card>
          <Banner tone="error">{errorMessage(overview.error)}</Banner>
          <Button label="Try again" variant="secondary" onPress={refresh} />
        </Card>
      ) : o ? (
        <>
          <Segmented options={PERIODS} value={days} onChange={setDays} />
          <Text style={[styles.muted, { marginTop: -space.sm }]}>
            {formatDate(o.period.start)} – {formatDate(o.period.end)}, the last {o.period.days} days of your data.
            {o.previous_kpis ? ' Changes compare with the previous ' + o.period.days + ' days.' : ''}
          </Text>

          {isSynthetic ? (
            <Banner tone="warning">Showing synthetic demo data. These figures do not describe a real business.</Banner>
          ) : null}

          <KpiGrid o={o} />

          <Card title="Daily revenue">
            <DailyLineChart points={o.daily.map((d) => ({ date: d.date, value: d.net_sales }))} />
            <ChartNote o={o} peak={trend.data?.peak_day} />
          </Card>

          {trend.data && trend.data.weekday_profile.length > 0 ? (
            <Card title="Average revenue by weekday">
              <WeekdayChart profile={trend.data.weekday_profile.map((w) => ({ day: w.day, value: w.avg_net_sales }))} />
            </Card>
          ) : null}

          {products.data && products.data.items.length > 0 ? (
            <Card title={`Top products (of ${products.data.total_products})`}>
              <ShareBars
                rows={products.data.items.map((p) => ({
                  key: p.product_id,
                  label: `${p.rank}. ${p.product_name ?? p.product_id}`,
                  sublabel: (
                    <>
                      {formatNumber(p.quantity)} sold
                      {p.category ? ` · ${p.category}` : ''}
                      {p.growth_pct != null ? ` · ${formatPct(p.growth_pct)} vs previous` : ''}
                    </>
                  ),
                  value: formatRM(p.revenue),
                  share: p.share_pct,
                  onPress: () =>
                    router.push({ pathname: '/product/[id]', params: { id: p.product_id, days: String(days) } }),
                }))}
              />
              <Text style={[styles.muted, { fontSize: 12 }]}>Percentages are each product’s share of total revenue; bars are scaled to the top seller.</Text>
            </Card>
          ) : null}

          {trend.data && trend.data.categories.length > 0 ? (
            <Card title="Revenue by category">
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

          <TrainingStatus compact />
        </>
      ) : null}
    </Screen>
  );
}

function ChartNote({ o, peak }: { o: Overview; peak?: { date: string; net_sales: number } | null }) {
  const closed = o.daily.filter((d) => d.net_sales == null).length;
  return (
    <Text style={[styles.muted, { fontSize: 12 }]}>
      {peak ? `Best day: ${formatDate(peak.date)} (${formatRM(peak.net_sales)}). ` : ''}
      {closed > 0 ? `${closed} day${closed > 1 ? 's' : ''} with no sales recorded ${closed > 1 ? 'are' : 'is'} not plotted.` : ''}
    </Text>
  );
}

type KpiDef = { label: string; value: string; growth: number | null | undefined };

function KpiGrid({ o }: { o: Overview }) {
  const k: Kpis = o.kpis;
  const g = o.growth_pct;
  const items: KpiDef[] = [
    { label: 'Revenue', value: formatRM(k.revenue), growth: g?.revenue },
    { label: 'Avg daily revenue', value: formatRM(k.avg_daily_revenue), growth: g?.avg_daily_revenue },
    { label: 'Items sold', value: formatNumber(k.quantity), growth: g?.quantity },
    k.transactions != null
      ? { label: 'Avg order value', value: formatRM(k.avg_order_value, 2), growth: g?.avg_order_value }
      : { label: 'Trading days', value: formatNumber(k.open_days), growth: null },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
      {items.map((it) => (
        <KpiCard key={it.label} {...it} />
      ))}
    </View>
  );
}

function KpiCard({ label, value, growth }: KpiDef) {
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
