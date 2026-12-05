import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';

import { useAddPeriodMutation, useDeletePeriodMutation, usePeriodsQuery, useRetrainMutation } from '@/api/api';
import type { UnusualPeriod } from '@/api/types';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Field, Loading, Screen, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate } from '@/lib/format';
import { FadeIn } from '@/lib/motion';
import { useTheme } from '@/theme';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00`));
const EXAMPLES = ['per.ex.pkp', 'per.ex.reno', 'per.ex.road', 'per.ex.event'] as const;

/** Mark dates that were not normal trading; they are left out of training at the next retrain. */
export default function UnusualPeriodsScreen() {
  useTheme();
  const { t } = useI18n();
  const params = useLocalSearchParams<{ start?: string; end?: string }>();
  const q = usePeriodsQuery();
  const [retrain, retraining] = useRetrainMutation();

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      <Text style={styles.body}>{t('per.intro')}</Text>

      {q.data?.needs_retrain ? (
        <Card style={{ borderColor: colors.primary, borderWidth: 1 }}>
          <Text style={styles.body}>{t('per.needsRetrain')}</Text>
          <TrainingStatus compact />
          <Button label={t('pf.retrain')} loading={retraining.isLoading} onPress={() => void retrain()} />
        </Card>
      ) : null}

      <AddForm initialStart={params.start} initialEnd={params.end} />

      <Card title={t('per.listTitle')}>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <Banner tone="error">{errorMessage(q.error)}</Banner>
        ) : q.data && q.data.items.length > 0 ? (
          q.data.items.map((p, i) => <PeriodRow key={p.id} p={p} last={i === q.data!.items.length - 1} />)
        ) : (
          <Text style={styles.muted}>{t('per.none')}</Text>
        )}
        {q.data?.recent_kept ? <Text style={[styles.muted, { fontSize: 12 }]}>{t('per.recentKept')}</Text> : null}
      </Card>
    </Screen>
  );
}

function AddForm({ initialStart, initialEnd }: { initialStart?: string; initialEnd?: string }) {
  useTheme();
  const { t } = useI18n();
  const [label, setLabel] = useState('');
  const [start, setStart] = useState(initialStart ?? '');
  const [end, setEnd] = useState(initialEnd ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [add, adding] = useAddPeriodMutation();

  const save = async () => {
    const s = start.trim();
    const e = end.trim();
    if (!validDate(s) || !validDate(e)) {
      setProblem(t('per.badDate'));
      return;
    }
    setProblem(null);
    const res = await add({ start: s, end: e, label: label.trim() });
    if ('error' in res && res.error) {
      setProblem(errorMessage(res.error));
      return;
    }
    setLabel('');
    setStart('');
    setEnd('');
  };

  return (
    <Card title={t('per.addTitle')}>
      <Field label={t('per.name')} value={label} onChangeText={setLabel} maxLength={100} autoCapitalize="sentences" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: -space.xs }}>
        {EXAMPLES.map((k) => (
          <Pressable
            key={k}
            accessibilityRole="button"
            onPress={() => setLabel(t(k))}
            style={({ pressed }) => ({
              paddingHorizontal: space.md,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: colors.primarySoft,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ color: colors.primary, fontSize: 13 }}>{t(k)}</Text>
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ flex: 1 }}>
          <Field label={t('per.start')} value={start} onChangeText={setStart} placeholder="2024-03-18" autoCorrect={false} maxLength={10} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label={t('per.end')} value={end} onChangeText={setEnd} placeholder="2024-05-03" autoCorrect={false} maxLength={10} />
        </View>
      </View>
      {problem ? <Banner tone="error">{problem}</Banner> : null}
      <Button label={t('per.save')} loading={adding.isLoading} disabled={!label.trim() || !start || !end} onPress={() => void save()} />
    </Card>
  );
}

function PeriodRow({ p, last }: { p: UnusualPeriod; last: boolean }) {
  useTheme();
  const { t } = useI18n();
  const [remove, removing] = useDeletePeriodMutation();
  return (
    <FadeIn
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: radius.sm,
          backgroundColor: p.applied ? colors.primarySoft : colors.warningSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Feather name={p.applied ? 'check' : 'clock'} size={16} color={p.applied ? colors.primary : colors.warning} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.body, { fontWeight: '600' }]} numberOfLines={1}>
          {p.label}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {formatDate(p.start)} – {formatDate(p.end)} · {t('per.days', { n: p.days })}
        </Text>
        <Text style={{ fontSize: 12, color: p.applied ? colors.primary : colors.warning }}>
          {p.applied ? t('per.leftOut', { n: p.days_left_out ?? 0 }) : t('per.pending')}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('per.delete', { name: p.label })}
        disabled={removing.isLoading}
        onPress={() => void remove(p.id)}
        hitSlop={8}
        style={({ pressed }) => ({ padding: space.sm, opacity: pressed || removing.isLoading ? 0.5 : 1 })}
      >
        <Feather name="trash-2" size={18} color={colors.danger} />
      </Pressable>
    </FadeIn>
  );
}
