import Feather from '@expo/vector-icons/Feather';
import { RefreshControl, Text, View } from 'react-native';

import { useEvaluationQuery } from '@/api/api';
import type { Evaluation, Metrics } from '@/api/types';
import { Banner, Button, Card, Loading, Screen, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { errorMessage, formatDate, formatRM } from '@/lib/format';
import { TIER_LABEL, isBaseline, modelAbout, modelName } from '@/lib/models';

const pct = (v: number | null | undefined, d = 1) => (v == null ? '–' : `${(v * 100).toFixed(d)}%`);

export default function ModelEvaluationScreen() {
  const q = useEvaluationQuery();
  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label="Loading model results…" />
      ) : q.error ? (
        <Card>
          <Banner tone={'status' in q.error && q.error.status === 404 ? 'info' : 'error'}>{errorMessage(q.error)}</Banner>
          <Button label="Try again" variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : q.data ? (
        <Body e={q.data} />
      ) : null}
    </Screen>
  );
}

function Body({ e }: { e: Evaluation }) {
  const H = e.max_horizon;
  const long = `h1_${H}`;
  const t7 = e.test?.h1_7;
  const tH = e.test?.[long];
  const baseTest = e.best_baseline.test?.[long];
  const p = e.evaluation_plan.periods;
  const coverage = e.interval_coverage?.test?.coverage;
  const target = e.intervals.coverage;

  return (
    <>
      {e.synthetic_data ? (
        <Banner tone="warning">
          This model was trained on synthetic demo data. Its accuracy says nothing about a real business.
        </Banner>
      ) : null}

      <Card title="In plain words">
        <Text style={styles.body}>
          On {e.evaluation_plan.test_days} recent days the model had never seen, its forecasts for the next 7 days were off
          by about <Text style={{ fontWeight: '700' }}>{formatRM(t7?.mae)}</Text> a day, or{' '}
          <Text style={{ fontWeight: '700' }}>{pct(t7?.wape)}</Text> of sales.
          {H > 7 ? ` Looking up to ${H} days ahead, the typical error was ${pct(tH?.wape)}.` : ''}
        </Text>
        <BaselineVerdict e={e} test={tH} baseline={baseTest} />
        <BiasNote m={tH} />
      </Card>

      <Card title="How reliable is the range?">
        <View style={{ flexDirection: 'row', gap: space.lg }}>
          <Stat label="Aimed for" value={pct(target, 0)} />
          <Stat label="Achieved in testing" value={pct(coverage, 0)} />
        </View>
        <Text style={styles.muted}>
          The shaded forecast range is meant to contain actual sales on {pct(target, 0)} of days.{' '}
          {coverage == null
            ? ''
            : Math.abs(coverage - target) <= 0.07
              ? 'In testing it was close to that, so the range is well calibrated.'
              : coverage < target
                ? 'In testing it was hit less often, so treat the range as too narrow: real swings can be bigger.'
                : 'In testing it was hit more often, so the range is on the cautious (wide) side.'}
        </Text>
        {e.intervals_50 ? (
          <Text style={styles.muted}>
            The darker inner range aims for {pct(e.intervals_50.coverage, 0)} of days
            {e.interval_coverage?.test_50?.coverage != null
              ? ` and held on ${pct(e.interval_coverage.test_50.coverage, 0)} in testing.`
              : '.'}
          </Text>
        ) : null}
      </Card>

      <RangeWidening e={e} />

      <Card title="Models compared">
        <Text style={styles.muted}>
          Error over the next {H} days (WAPE, lower is better). Validation chose the model; the test period then checked it
          once.
        </Text>
        <CandidateBars e={e} metric={long} />
      </Card>

      <Card title="How it was tested">
        <Timeline
          rows={[
            { label: 'Training', start: p.train_start, end: p.train_end, tone: colors.border },
            { label: 'Validation', start: p.val_start, end: p.val_end, tone: '#9CC9C2' },
            { label: 'Test', start: p.test_start, end: p.test_end, tone: colors.primary },
          ]}
        />
        <Text style={styles.muted}>
          Rolling-origin backtesting: each model was refit {e.evaluation_plan.val_origins} times across the validation
          period and asked to forecast up to {H} days ahead each time, using only data available on that day. The best
          one was then tested {e.evaluation_plan.test_origins} times on the final {e.evaluation_plan.test_days} days.
          Finally it was retrained on all your data to make the forecast you see.
        </Text>
      </Card>

      <Card title="Model details">
        <Detail label="Model" value={modelName(e.selected)} />
        {modelAbout(e.selected) ? <Text style={styles.muted}>{modelAbout(e.selected)}</Text> : null}
        <Detail label="Data size" value={TIER_LABEL[e.tier] ?? e.tier} />
        <Detail label="Trained on" value={`${formatDate(e.data_range.start)} – ${formatDate(e.data_range.end)}`} />
        <Detail label="Trained" value={formatDate(e.trained_at)} />
        <Detail label="Forecasts up to" value={`${H} days ahead`} />
      </Card>

      <Card title="Terms">
        <Text style={styles.muted}>
          <Text style={{ fontWeight: '600', color: colors.text }}>Typical error (MAE)</Text>: the average gap between
          forecast and actual daily sales, in RM.
        </Text>
        <Text style={styles.muted}>
          <Text style={{ fontWeight: '600', color: colors.text }}>WAPE</Text>: total error as a share of total sales. 10%
          means forecasts were off by RM 10 for every RM 100 sold.
        </Text>
      </Card>
    </>
  );
}

const ratioPct = (r: number) => `${r >= 1 ? '+' : '−'}${Math.abs((r - 1) * 100).toFixed(0)}%`;

/** How far actual sales landed from the forecast, by how far ahead the forecast was made. */
function RangeWidening({ e }: { e: Evaluation }) {
  const rows = e.intervals.buckets
    .filter(([lo]) => lo <= e.max_horizon)
    .map(([lo, hi]) => {
      const key = `${lo}-${hi}`;
      const outer = e.intervals.quantiles[key];
      const inner = e.intervals_50?.quantiles[key];
      return outer ? { key, label: `${lo}–${Math.min(hi, e.max_horizon)} days ahead`, outer, inner } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r != null);
  if (!rows.length) return null;
  return (
    <Card title="Range by distance ahead">
      <Text style={styles.muted}>
        Actual sales compared with the forecast on past days, by how far ahead the forecast was made.
      </Text>
      {rows.map((r) => (
        <View key={r.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
          <Text style={styles.body}>{r.label}</Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.body, { fontWeight: '600' }]}>
              {ratioPct(r.outer[0])} to {ratioPct(r.outer[1])}
            </Text>
            {r.inner ? (
              <Text style={[styles.muted, { fontSize: 13 }]}>
                half of days: {ratioPct(r.inner[0])} to {ratioPct(r.inner[1])}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
      <Text style={[styles.muted, { fontSize: 12 }]}>
        Bold figures cover {pct(e.intervals.coverage, 0)} of days. These percentages build the shaded ranges on the
        forecast chart.
      </Text>
    </Card>
  );
}

function BaselineVerdict({ e, test, baseline }: { e: Evaluation; test?: Metrics; baseline?: Metrics }) {
  const base = modelName(e.best_baseline.name);
  if (e.tier === 'small') {
    return (
      <Text style={styles.muted}>
        With under about 10 months of history only simple rules are compared; machine-learning models are tried once you
        have more data.
      </Text>
    );
  }
  if (isBaseline(e.selected)) {
    return (
      <Text style={styles.muted}>
        No advanced model beat the simple “{base}” rule on your data, so Predictly uses that rule. That is an honest
        result, not a fault.
      </Text>
    );
  }
  if (test?.wape != null && baseline?.wape != null && baseline.wape > 0) {
    const gain = (1 - test.wape / baseline.wape) * 100;
    return (
      <Text style={styles.muted}>
        {gain >= 0
          ? `That is ${gain.toFixed(0)}% less error than the simple “${base}” rule on the same test days.`
          : `On the test days it did ${Math.abs(gain).toFixed(0)}% worse than the simple “${base}” rule, even though it won during validation. Treat its forecasts with extra care.`}
      </Text>
    );
  }
  return null;
}

function BiasNote({ m }: { m?: Metrics }) {
  if (!m || m.bias == null || m.mae == null) return null;
  if (Math.abs(m.bias) < 0.25 * m.mae) {
    return <Text style={styles.muted}>It does not consistently forecast too high or too low.</Text>;
  }
  return (
    <Text style={styles.muted}>
      On average it forecast {formatRM(Math.abs(m.bias))} a day too {m.bias > 0 ? 'high' : 'low'}.
    </Text>
  );
}

function CandidateBars({ e, metric }: { e: Evaluation; metric: string }) {
  const rows = Object.entries(e.candidates)
    .map(([id, c]) => ({ id, val: c.validation?.[metric]?.wape ?? null, test: c.test?.[metric]?.wape ?? null }))
    .sort((a, b) => (a.val ?? Infinity) - (b.val ?? Infinity));
  const max = Math.max(...rows.map((r) => Math.max(r.val ?? 0, r.test ?? 0)), 0.0001);

  return (
    <View style={{ gap: space.md }}>
      {rows.map((r) => {
        const chosen = r.id === e.selected;
        return (
          <View key={r.id} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
              {chosen ? <Feather name="check-circle" size={14} color={colors.primary} /> : null}
              <Text style={[styles.body, { fontWeight: chosen ? '600' : '400', flex: 1 }]}>
                {modelName(r.id)}
                {chosen ? ' (selected)' : ''}
              </Text>
            </View>
            <Bar label="Validation" value={r.val} max={max} strong={chosen} />
            {r.test != null ? <Bar label="Test" value={r.test} max={max} strong={chosen} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function Bar({ label, value, max, strong }: { label: string; value: number | null; max: number; strong: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Text style={[styles.muted, { width: 72, fontSize: 12 }]}>{label}</Text>
      <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: '#ECEEEB' }}>
        {value != null ? (
          <View
            style={{
              width: `${Math.max((value / max) * 100, 2)}%`,
              height: 8,
              borderRadius: 4,
              backgroundColor: strong ? colors.primary : '#9AA39E',
            }}
          />
        ) : null}
      </View>
      <Text style={{ width: 48, textAlign: 'right', fontSize: 13, color: colors.text }}>{pct(value)}</Text>
    </View>
  );
}

function Timeline({ rows }: { rows: { label: string; start: string; end: string; tone: string }[] }) {
  const t = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
  const lo = t(rows[0].start);
  const span = Math.max(t(rows[rows.length - 1].end) - lo, 1);
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', height: 14, borderRadius: radius.sm, overflow: 'hidden', gap: 2 }}>
        {rows.map((r) => (
          <View key={r.label} style={{ flex: Math.max(t(r.end) - t(r.start), 1) / span, backgroundColor: r.tone }} />
        ))}
      </View>
      {rows.map((r) => (
        <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: r.tone }} />
          <Text style={[styles.body, { width: 84 }]}>{r.label}</Text>
          <Text style={styles.muted}>
            {formatDate(r.start)} – {formatDate(r.end)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View>
      <Text style={styles.muted}>{label}</Text>
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{value}</Text>
    </View>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
      <Text style={[styles.muted, { flexShrink: 0 }]}>{label}</Text>
      <Text style={[styles.body, { flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
}
