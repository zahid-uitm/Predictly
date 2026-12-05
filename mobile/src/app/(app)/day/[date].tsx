import Feather from '@expo/vector-icons/Feather';
import { Link, useLocalSearchParams } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';

import { useExplanationQuery } from '@/api/api';
import type { DayExplanation, Explanation } from '@/api/types';
import { RangeBar, Waterfall } from '@/components/explain';
import { Banner, Button, Card, Loading, Screen, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { errorMessage, formatDate, formatRM } from '@/lib/format';
import { modelName } from '@/lib/models';

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${formatDate(iso)}`;
}

export default function DayExplanationScreen() {
  const params = useLocalSearchParams<{ date: string; horizon?: string }>();
  const date = String(params.date);
  const horizon = Math.max(Number(params.horizon) || 7, 1);
  const q = useExplanationQuery({ horizon });
  const day = q.data?.days.find((d) => d.date === date);

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label="Working out why…" />
      ) : q.error ? (
        <Card>
          <Banner tone="error">{errorMessage(q.error)}</Banner>
          <Button label="Try again" variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : q.data && day ? (
        <Body e={q.data} day={day} />
      ) : (
        <Card>
          <Banner tone="info">This day is not in the current forecast.</Banner>
        </Card>
      )}
    </Screen>
  );
}

function Body({ e, day }: { e: Explanation; day: DayExplanation }) {
  return (
    <>
      <Title subtitle={`${day.h} day${day.h > 1 ? 's' : ''} after your latest data`}>{longDate(day.date)}</Title>
      {day.holiday ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -space.sm }}>
          <Feather name="calendar" size={14} color={colors.warning} />
          <Text style={{ color: colors.warning, fontSize: 14 }}>{day.holiday}</Text>
        </View>
      ) : null}
      {e.model.synthetic_data ? (
        <Banner tone="warning">Trained on synthetic demo data: this is a demonstration, not a real forecast.</Banner>
      ) : null}

      <Card title="Expected sales">
        <Text style={{ fontSize: 30, fontWeight: '700', color: colors.text }}>{formatRM(day.forecast)}</Text>
        <RangeBar
          forecast={day.forecast}
          lower={day.lower}
          upper={day.upper}
          lower50={day.lower_50}
          upper50={day.upper_50}
          coverage={e.interval.coverage}
          innerCoverage={e.interval.inner_coverage}
        />
        <Text style={[styles.muted, { fontSize: 12 }]}>
          The ranges come from how far off this model was on past days at the same distance ahead. They usually widen the
          further ahead you look.
        </Text>
      </Card>

      <Card title="Why this number">
        <Text style={styles.muted}>{e.summary}</Text>
        <Why e={e} day={day} />
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Feather name="cpu" size={16} color={colors.muted} />
          <Text style={[styles.body, { flex: 1 }]}>
            Model: <Text style={{ fontWeight: '600' }}>{modelName(e.model.name)}</Text>
          </Text>
        </View>
        <Link href="/drivers" style={{ color: colors.primary, fontWeight: '600', fontSize: 15 }}>
          What drives your sales overall? →
        </Link>
        <Link href="/model" style={{ color: colors.primary, fontWeight: '600', fontSize: 15 }}>
          How accurate is this model? →
        </Link>
      </Card>
    </>
  );
}

function Why({ e, day }: { e: Explanation; day: DayExplanation }) {
  if ((e.method === 'shap' || e.method === 'sarimax_effects') && day.base) {
    const effects = Object.entries(day.calendar_effects_pct ?? {});
    return (
      <View style={{ gap: space.md }}>
        <Waterfall
          base={day.base.value}
          baseLabel={day.base.label}
          contributions={day.contributions}
          total={day.yhat}
        />
        {e.method === 'shap' && day.base.level_28d != null ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            Your recent sales level (28-day average) going into this day: {formatRM(day.base.level_28d)}. Teal bars
            push the forecast up, amber bars push it down.
          </Text>
        ) : null}
        {e.method === 'sarimax_effects' ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {effects.length
              ? `Calendar effects learned from your history: ${effects
                  .map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}%`)
                  .join(', ')}.`
              : 'No public holiday, Ramadan, festive season or payday applies to this day, so the forecast is the time-series part alone.'}
          </Text>
        ) : null}
        {day.clipped ? (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            The model’s raw estimate was below zero and was raised to RM 0, so the parts don’t add up exactly.
          </Text>
        ) : null}
      </View>
    );
  }
  if (day.sources && day.sources.length) {
    return (
      <View style={{ gap: space.sm }}>
        {day.note ? <Text style={styles.body}>{day.note}</Text> : null}
        {day.sources.map((s) => (
          <View key={s.date} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={styles.body}>{longDate(s.date)}</Text>
            <Text style={[styles.body, { fontWeight: '600' }]}>{formatRM(s.value)}</Text>
          </View>
        ))}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingTop: space.sm,
          }}
        >
          <Text style={[styles.body, { fontWeight: '700' }]}>{day.sources.length > 1 ? 'Average' : 'Forecast'}</Text>
          <Text style={[styles.body, { fontWeight: '700' }]}>{formatRM(day.yhat)}</Text>
        </View>
        <Text style={[styles.muted, { fontSize: 12 }]}>
          This simple rule ignores holidays and trends. It was chosen because it was the most accurate option for the
          amount of history you have.
        </Text>
      </View>
    );
  }
  return <Text style={styles.muted}>No breakdown is available for this model.</Text>;
}
