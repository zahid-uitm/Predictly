import { RefreshControl, Text, View } from 'react-native';

import { useDriversQuery, useRetrainMutation } from '@/api/api';
import type { SalesDrivers } from '@/api/types';
import { DivergingBars, signedRM } from '@/components/explain';
import { ShareBars } from '@/components/charts';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Loading, Screen, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { errorMessage, formatDate, formatRM } from '@/lib/format';
import { modelName } from '@/lib/models';

const pctText = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}%`;

export default function DriversScreen() {
  const q = useDriversQuery();
  const [retrain, retrainState] = useRetrainMutation();
  const message = q.error ? errorMessage(q.error) : '';
  const needsRetrain = /retrain/i.test(message);

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label="Loading sales drivers…" />
      ) : q.error ? (
        <Card title="Sales drivers">
          <Banner tone={'status' in q.error && q.error.status === 404 ? 'info' : 'error'}>{message}</Banner>
          {needsRetrain ? (
            <>
              <Button
                label="Retrain model"
                onPress={() => void retrain()}
                loading={retrainState.isLoading}
                disabled={retrainState.isLoading}
              />
              <TrainingStatus compact />
            </>
          ) : null}
        </Card>
      ) : q.data ? (
        <Body d={q.data} />
      ) : null}
    </Screen>
  );
}

function Body({ d }: { d: SalesDrivers }) {
  const events = [...d.events].sort((a, b) => Math.abs(b.avg_effect_rm) - Math.abs(a.avg_effect_rm));
  return (
    <>
      <View style={{ gap: 2 }}>
        <Text style={styles.title}>What drives your sales</Text>
        <Text style={styles.muted}>
          Patterns in your sales from {formatDate(d.window.start)} to {formatDate(d.window.end)} ({d.window.days} trading
          days, average {formatRM(d.avg_daily_sales)} a day).
        </Text>
      </View>

      {d.synthetic_data ? (
        <Banner tone="warning">Based on synthetic demo data: these patterns were written into the simulator.</Banner>
      ) : null}

      {d.is_forecast_model ? (
        <Banner tone="info">These come from the same XGBoost model that makes your forecast.</Banner>
      ) : (
        <Banner tone="info">
          These patterns come from a separate XGBoost model fitted to your history
          {d.surrogate_validation_wape != null
            ? ` (forecast error ${(d.surrogate_validation_wape * 100).toFixed(1)}% in validation)`
            : ''}
          . They describe your past sales. Your forecast is made by the {modelName(d.forecast_model)}, which works
          differently.
        </Banner>
      )}

      {d.weekday_effects.length ? (
        <Card title="Day of the week">
          <Text style={styles.muted}>How much each weekday adds to or takes from a typical day.</Text>
          <DivergingBars
            rows={d.weekday_effects.map((w) => ({
              key: w.day,
              label: w.day,
              value: w.avg_effect_rm,
              valueText: `${signedRM(w.avg_effect_rm)} (${pctText(w.avg_effect_pct)})`,
            }))}
          />
        </Card>
      ) : null}

      {events.length ? (
        <Card title="Holidays and calendar events">
          <Text style={styles.muted}>Average effect on days when the event applied.</Text>
          <DivergingBars
            rows={events.map((e) => ({
              key: e.key,
              label: e.label,
              sublabel: `${e.days} day${e.days > 1 ? 's' : ''} in this period${e.days < 5 ? ' · few examples, treat as rough' : ''}`,
              value: e.avg_effect_rm,
              valueText: `${signedRM(e.avg_effect_rm)} (${pctText(e.avg_effect_pct)})`,
            }))}
          />
        </Card>
      ) : null}

      <Card title="What matters most">
        <Text style={styles.muted}>
          Share of the model’s day-to-day reasoning (average size of each factor’s SHAP value).
        </Text>
        <ShareBars
          rows={d.importance
            .filter((r) => r.share_pct >= 0.5)
            .map((r) => ({
              key: r.key,
              label: r.label,
              value: `±${formatRM(r.mean_abs_rm)}`,
              share: r.share_pct,
            }))}
        />
      </Card>

      <Card title="How to read this">
        <Text style={styles.muted}>
          Effects are SHAP values: for each day, how much a factor moved the model’s estimate away from an average day
          at your sales level. They show associations in your history, not guaranteed causes. A holiday effect, for
          example, may also include anything else that tends to happen on those days.
        </Text>
      </Card>
      <View style={{ height: space.sm }} />
      <Text style={[styles.muted, { fontSize: 12, textAlign: 'center', color: colors.muted }]}>
        Model {d.model} · trained with your latest import
      </Text>
    </>
  );
}
