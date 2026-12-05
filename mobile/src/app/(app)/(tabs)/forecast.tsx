import Feather from '@expo/vector-icons/Feather';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';

import { useEvaluationQuery, useForecastQuery } from '@/api/api';
import type { Forecast, ForecastPoint } from '@/api/types';
import { ForecastChart } from '@/components/ForecastChart';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { errorMessage, formatDate, formatRM } from '@/lib/format';
import { modelName } from '@/lib/models';

const HORIZONS = [7, 14, 30];
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekday(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export default function ForecastScreen() {
  const evaluation = useEvaluationQuery();
  const maxH = evaluation.data?.max_horizon ?? 14;
  const options = HORIZONS.filter((h) => h <= maxH).map((h) => ({ label: `${h} days`, value: h }));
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
      <Title subtitle="Expected daily sales, with a range for how far off they could be.">Sales forecast</Title>

      {noModel ? (
        <Card title="No forecast yet">
          <Text style={styles.muted}>
            A forecast model is trained automatically after you import at least 90 days of sales.
          </Text>
          <TrainingStatus />
          <Button label="Import sales data" variant="secondary" onPress={() => router.navigate('/import')} />
        </Card>
      ) : evaluation.isLoading || forecast.isLoading ? (
        <Loading label="Loading forecast…" />
      ) : evaluation.error || forecast.error ? (
        <Card>
          <Banner tone="error">{errorMessage(evaluation.error ?? forecast.error)}</Banner>
          <Button label="Try again" variant="secondary" onPress={refresh} />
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
  const pct = Math.round(f.interval.coverage * 100);
  const tested = f.interval.test_coverage;
  const first = f.forecast[0]?.date;
  const last = f.forecast[f.forecast.length - 1]?.date;

  return (
    <>
      {options.length > 1 ? <Segmented options={options} value={horizon} onChange={onHorizon} /> : null}
      <Text style={[styles.muted, { marginTop: -space.sm }]}>
        {formatDate(first)} – {formatDate(last)}. Forecasts start the day after your latest data (
        {formatDate(f.model.data_end)}).{maxH < 30 ? ` With your amount of history, up to ${maxH} days ahead can be forecast.` : ''}
      </Text>

      {f.warnings.map((w) => (
        <Banner key={w} tone="warning">
          {w}
        </Banner>
      ))}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        <Card style={{ flexGrow: 1, flexBasis: '45%', minWidth: 150, gap: space.xs }}>
          <Text style={styles.muted}>Expected total, {f.horizon} days</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{formatRM(f.total_yhat)}</Text>
        </Card>
        <Card style={{ flexGrow: 1, flexBasis: '45%', minWidth: 150, gap: space.xs }}>
          <Text style={styles.muted}>Average per day</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{formatRM(f.total_yhat / f.horizon)}</Text>
        </Card>
      </View>

      <Card title="Actual vs forecast">
        <ForecastChart
          history={f.history}
          forecast={f.forecast}
          coverage={f.interval.coverage}
          innerCoverage={f.interval.inner_coverage ?? null}
        />
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {f.interval.inner_coverage
            ? `The darker band is a ${Math.round(f.interval.inner_coverage * 100)}% range (about half of days land inside it); the lighter band is an ${pct}% range (most days).`
            : `The shaded band is an ${pct}% range: on most days, sales should land inside it.`}
          {tested != null ? ` When tested on recent weeks the model had not seen, it held ${Math.round(tested * 100)}% of the time.` : ''}
        </Text>
      </Card>

      <Card title="Day by day">
        <Text style={[styles.muted, { marginTop: -space.xs }]}>Tap a day to see why it is forecast that way.</Text>
        <View style={{ gap: 0 }}>
          {f.forecast.map((p, i) => (
            <DayRow key={p.date} p={p} horizon={f.horizon} last={i === f.forecast.length - 1} />
          ))}
        </View>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Feather name="cpu" size={16} color={colors.muted} />
          <Text style={[styles.body, { flex: 1 }]}>
            Model: <Text style={{ fontWeight: '600' }}>{modelName(f.model.name)}</Text>
          </Text>
        </View>
        <Link href="/model" style={{ color: colors.primary, fontWeight: '600', fontSize: 15 }}>
          How accurate is this forecast? →
        </Link>
        <Link href="/drivers" style={{ color: colors.primary, fontWeight: '600', fontSize: 15 }}>
          What drives your sales? →
        </Link>
      </Card>
    </>
  );
}

function DayRow({ p, horizon, last }: { p: ForecastPoint; horizon: number; last: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Shows why this day is forecast this way"
      onPress={() => router.push({ pathname: '/day/[date]', params: { date: p.date, horizon: String(horizon) } })}
      style={({ pressed }) => ({
        paddingVertical: space.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
        gap: 4,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.sm }}>
        <Text style={[styles.body, { fontWeight: '500' }]}>
          {weekday(p.date)}, {formatDate(p.date, false)}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text style={[styles.body, { fontWeight: '600' }]}>{formatRM(p.yhat)}</Text>
          <Feather name="chevron-right" size={16} color={colors.muted} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap', flex: 1 }}>
          {p.holiday ? <Tag icon="calendar" text={p.holiday} /> : null}
          {p.low_confidence ? <Tag icon="alert-circle" text="Less certain" /> : null}
        </View>
        <Text style={[styles.muted, { fontSize: 13 }]}>
          {formatRM(p.lower)} – {formatRM(p.upper)}
        </Text>
      </View>
    </Pressable>
  );
}

function Tag({ icon, text }: { icon: React.ComponentProps<typeof Feather>['name']; text: string }) {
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
