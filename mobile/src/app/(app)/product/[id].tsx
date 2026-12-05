import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useProductDetailQuery } from '@/api/api';
import type { ProductDetail } from '@/api/types';
import { DailyLineChart, WeekdayChart } from '@/components/charts';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';

const PERIODS = [
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
  { label: '1 year', value: 365 },
];

const units = (v: number) => `${formatNumber(v, v < 10 && v % 1 !== 0 ? 1 : 0)} sold`;

export default function ProductDetailScreen() {
  const params = useLocalSearchParams<{ id: string; days?: string }>();
  const id = String(params.id);
  const initial = Number(params.days);
  const [days, setDays] = useState(PERIODS.some((p) => p.value === initial) ? initial : 90);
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
        <Loading label="Loading product…" />
      ) : q.error ? (
        <Card>
          <Banner tone="error">{errorMessage(q.error)}</Banner>
          <Button label="Try again" variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : d ? (
        <Body d={d} days={days} onDays={setDays} />
      ) : null}
    </Screen>
  );
}

function Body({ d, days, onDays }: { d: ProductDetail; days: number; onDays: (v: number) => void }) {
  const k = d.kpis;
  const g = d.growth_pct;
  const subtitle = [d.category, d.product_id, d.unit_price != null ? `list price ${formatRM(d.unit_price, 2)}` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Title subtitle={subtitle}>{d.product_name ?? d.product_id}</Title>
      <Segmented options={PERIODS} value={days} onChange={onDays} />
      <Text style={[styles.muted, { marginTop: -space.sm }]}>
        {formatDate(d.period.start)} – {formatDate(d.period.end)}
        {d.previous_kpis ? `. Changes compare with the previous ${d.period.days} days.` : '.'}
      </Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        <Kpi label="Units sold" value={formatNumber(k.quantity)} growth={g?.quantity} />
        <Kpi label="Revenue" value={formatRM(k.revenue)} growth={g?.revenue} />
        <Kpi label="Avg per open day" value={formatNumber(k.avg_daily_quantity, 1)} growth={g?.avg_daily_quantity} />
        <Kpi label="Avg selling price" value={formatRM(k.avg_price, 2)} />
      </View>

      <Card>
        <Fact icon="award" text={k.revenue_rank ? `#${k.revenue_rank} of ${k.products_in_period} products by revenue` : 'Not sold in this period'} />
        {k.revenue_share_pct != null ? <Fact icon="pie-chart" text={`${k.revenue_share_pct.toFixed(1)}% of your revenue`} /> : null}
        {k.open_days ? (
          <Fact icon="calendar" text={`Sold on ${k.days_sold} of ${k.open_days} trading days`} />
        ) : null}
        <Fact icon="clock" text={`First sold ${formatDate(d.first_sold)}, last sold ${formatDate(d.last_sold)}`} />
      </Card>

      <Card title="Units sold per day">
        <DailyLineChart
          label="Units sold per day"
          points={d.daily.map((p) => ({ date: p.date, value: p.quantity }))}
          formatValue={units}
        />
        {d.daily.some((p) => p.quantity == null) ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>Days with no sales recorded at all are not plotted.</Text>
        ) : null}
      </Card>

      {d.weekday_profile.length > 0 ? (
        <Card title="Average units by weekday">
          <WeekdayChart
            label="Average units by weekday"
            profile={d.weekday_profile.map((w) => ({ day: w.day, value: w.avg_quantity }))}
            formatValue={(v) => `${formatNumber(v, 1)} units`}
          />
          <Text style={[styles.muted, { fontSize: 12 }]}>Useful for planning prep and stock by day of the week.</Text>
        </Card>
      ) : null}
    </>
  );
}

function Kpi({ label, value, growth }: { label: string; value: string; growth?: number | null }) {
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
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Feather name={icon} size={16} color={colors.primary} />
      <Text style={[styles.body, { flex: 1 }]}>{text}</Text>
    </View>
  );
}
