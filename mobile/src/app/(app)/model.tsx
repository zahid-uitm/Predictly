import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { RefreshControl, Text, View } from 'react-native';

import { useEvaluationQuery } from '@/api/api';
import type { Evaluation, Metrics } from '@/api/types';
import { Banner, Button, Card, Collapsible, LinkRow, Loading, Screen, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n, type TKey } from '@/i18n';
import { errorMessage, formatDate, formatRM } from '@/lib/format';
import { isBaseline, modelAbout, modelName, modelTechName, tierLabel } from '@/lib/models';
import { useTheme } from '@/theme';

const pct = (v: number | null | undefined, d = 0) => (v == null ? '–' : `${(v * 100).toFixed(d)}%`);

/** WAPE -> a word an owner understands. */
function verdict(wape: number | null | undefined): { key: TKey; tone: string; bg: string; icon: 'check-circle' | 'alert-circle' } {
  if (wape == null) return { key: 'acc.verdict.fair', tone: colors.muted, bg: colors.border, icon: 'alert-circle' };
  if (wape < 0.1) return { key: 'acc.verdict.excellent', tone: colors.success, bg: colors.successSoft, icon: 'check-circle' };
  if (wape < 0.2) return { key: 'acc.verdict.good', tone: colors.success, bg: colors.successSoft, icon: 'check-circle' };
  if (wape < 0.3) return { key: 'acc.verdict.fair', tone: colors.warning, bg: colors.warningSoft, icon: 'alert-circle' };
  return { key: 'acc.verdict.rough', tone: colors.danger, bg: colors.dangerSoft, icon: 'alert-circle' };
}

export default function ModelEvaluationScreen() {
  useTheme();
  const { t } = useI18n();
  const q = useEvaluationQuery();
  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label={t('acc.loading')} />
      ) : q.error ? (
        <Card>
          <Banner tone={'status' in q.error && q.error.status === 404 ? 'info' : 'error'}>{errorMessage(q.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={() => void q.refetch()} />
        </Card>
      ) : q.data ? (
        <Body e={q.data} />
      ) : null}
    </Screen>
  );
}

function Body({ e }: { e: Evaluation }) {
  useTheme();
  const { t } = useI18n();
  const H = e.max_horizon;
  const long = `h1_${H}`;
  const t7 = e.test?.h1_7;
  const tH = e.test?.[long];
  const baseTest = e.best_baseline.test?.[long];
  const p = e.evaluation_plan.periods;
  const v = verdict(t7?.wape);

  return (
    <>
      {e.synthetic_data ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}
      {e.unusual_periods?.days_left_out ? (
        <Card>
          <Text style={styles.body}>{t('acc.leftOut', { n: e.unusual_periods.days_left_out })}</Text>
          <LinkRow label={`${t('acct.periodsOpen')} →`} onPress={() => router.push('/periods')} />
        </Card>
      ) : null}

      <Card title={t('acc.trustTitle')}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            alignSelf: 'flex-start',
            backgroundColor: v.bg,
            borderRadius: radius.md,
            paddingHorizontal: space.md,
            paddingVertical: space.sm,
          }}
        >
          <Feather name={v.icon} size={20} color={v.tone} />
          <Text style={{ fontSize: 18, fontWeight: '700', color: v.tone }}>{t(v.key)}</Text>
        </View>
        <Text style={styles.body}>{t('acc.typical', { rm: formatRM(t7?.mae), pct: pct(t7?.wape) })}</Text>
        {H > 7 ? <Text style={styles.body}>{t('acc.longer', { n: H, pct: pct(tH?.wape) })}</Text> : null}
        <BaselineVerdict e={e} test={tH} baseline={baseTest} />
        <BiasNote m={tH} />
        <Text style={styles.muted}>{t('acc.howChecked', { days: e.evaluation_plan.test_days })}</Text>
      </Card>

      <RangeReliability e={e} />

      <Collapsible title={t('common.technical')} hint={t('common.technicalHint')}>
        <RangeWidening e={e} />

        <Section title={t('acc.models')}>
          <Text style={styles.muted}>{t('acc.modelsNote', { n: H })}</Text>
          <CandidateBars e={e} metric={long} />
        </Section>

        <Section title={t('acc.tested')}>
          <Timeline
            rows={[
              { label: t('acc.training'), start: p.train_start, end: p.train_end, tone: colors.barMuted },
              { label: t('acc.validation'), start: p.val_start, end: p.val_end, tone: colors.validation },
              { label: t('acc.test'), start: p.test_start, end: p.test_end, tone: colors.primary },
            ]}
          />
          <Text style={styles.muted}>
            {t('acc.testedBody', {
              v: e.evaluation_plan.val_origins,
              h: H,
              t: e.evaluation_plan.test_origins,
              d: e.evaluation_plan.test_days,
            })}
          </Text>
        </Section>

        <Section title={t('acc.details')}>
          <Detail label={t('acc.model')} value={`${modelName(e.selected)} (${modelTechName(e.selected)})`} />
          {modelAbout(e.selected) ? <Text style={styles.muted}>{modelAbout(e.selected)}</Text> : null}
          <Detail label={t('acc.dataSize')} value={tierLabel(e.tier)} />
          <Detail label={t('acc.trainedOn')} value={`${formatDate(e.data_range.start)} – ${formatDate(e.data_range.end)}`} />
          <Detail label={t('acc.trained')} value={formatDate(e.trained_at)} />
          <Detail label={t('acc.upTo')} value={t('acc.daysAheadN', { n: H })} />
          <Detail label={`MAE (7 / ${H})`} value={`${formatRM(t7?.mae)} / ${formatRM(tH?.mae)}`} />
          <Detail label={`WAPE (7 / ${H})`} value={`${pct(t7?.wape, 1)} / ${pct(tH?.wape, 1)}`} />
        </Section>

        <Section title={t('acc.terms')}>
          <Text style={styles.muted}>{t('acc.termMae')}</Text>
          <Text style={styles.muted}>{t('acc.termWape')}</Text>
        </Section>
      </Collapsible>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  useTheme();
  return (
    <View style={{ gap: space.md, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.lg }}>
      <Text style={[styles.body, { fontWeight: '600' }]}>{title}</Text>
      {children}
    </View>
  );
}

function RangeReliability({ e }: { e: Evaluation }) {
  useTheme();
  const { t } = useI18n();
  const coverage = e.interval_coverage?.test?.coverage;
  const target = e.intervals.coverage;
  const inner = e.interval_coverage?.test_50?.coverage;
  if (coverage == null) return null;
  const note =
    Math.abs(coverage - target) <= 0.07 ? t('acc.rangeGood') : coverage < target ? t('acc.rangeNarrow') : t('acc.rangeWide');
  return (
    <Card title={t('acc.rangeTitle')}>
      <Text style={styles.body}>{t('acc.rangeBody', { got: pct(coverage), aim: pct(target) })}</Text>
      {e.intervals_50 && inner != null ? (
        <Text style={styles.body}>{t('acc.rangeBody50', { got: pct(inner), aim: pct(e.intervals_50.coverage) })}</Text>
      ) : null}
      <Text style={styles.muted}>{note}</Text>
    </Card>
  );
}

const ratioPct = (r: number) => `${r >= 1 ? '+' : '−'}${Math.abs((r - 1) * 100).toFixed(0)}%`;

/** How far actual sales landed from the forecast, by how far ahead the forecast was made. */
function RangeWidening({ e }: { e: Evaluation }) {
  useTheme();
  const { t } = useI18n();
  const rows = e.intervals.buckets
    .filter(([lo]) => lo <= e.max_horizon)
    .map(([lo, hi]) => {
      const key = `${lo}-${hi}`;
      const outer = e.intervals.quantiles[key];
      const inner = e.intervals_50?.quantiles[key];
      return outer ? { key, label: t('acc.daysAhead', { a: lo, b: Math.min(hi, e.max_horizon) }), outer, inner } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r != null);
  if (!rows.length) return null;
  return (
    <View style={{ gap: space.md }}>
      <Text style={[styles.body, { fontWeight: '600' }]}>{t('acc.byDistance')}</Text>
      <Text style={styles.muted}>{t('acc.byDistanceNote')}</Text>
      {rows.map((r) => (
        <View key={r.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
          <Text style={styles.body}>{r.label}</Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.body, { fontWeight: '600' }]}>
              {t('acc.span', { lo: ratioPct(r.outer[0]), hi: ratioPct(r.outer[1]) })}
            </Text>
            {r.inner ? (
              <Text style={[styles.muted, { fontSize: 13 }]}>
                {t('acc.half', { lo: ratioPct(r.inner[0]), hi: ratioPct(r.inner[1]) })}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
      <Text style={[styles.muted, { fontSize: 12 }]}>{t('acc.boldNote', { pct: pct(e.intervals.coverage) })}</Text>
    </View>
  );
}

function BaselineVerdict({ e, test, baseline }: { e: Evaluation; test?: Metrics; baseline?: Metrics }) {
  useTheme();
  const { t } = useI18n();
  const name = modelName(e.best_baseline.name);
  if (e.tier === 'small') return <Text style={styles.muted}>{t('acc.small')}</Text>;
  if (isBaseline(e.selected)) return <Text style={styles.muted}>{t('acc.simpleChosen', { name })}</Text>;
  if (test?.wape != null && baseline?.wape != null && baseline.wape > 0) {
    const gain = (1 - test.wape / baseline.wape) * 100;
    return (
      <Text style={styles.body}>
        {gain >= 0
          ? t('acc.beats', { pct: `${gain.toFixed(0)}%`, name })
          : t('acc.worse', { pct: `${Math.abs(gain).toFixed(0)}%`, name })}
      </Text>
    );
  }
  return null;
}

function BiasNote({ m }: { m?: Metrics }) {
  useTheme();
  const { t } = useI18n();
  if (!m || m.bias == null || m.mae == null) return null;
  if (Math.abs(m.bias) < 0.25 * m.mae) return <Text style={styles.muted}>{t('acc.noBias')}</Text>;
  return (
    <Text style={styles.muted}>
      {m.bias > 0 ? t('acc.biasHigh', { rm: formatRM(Math.abs(m.bias)) }) : t('acc.biasLow', { rm: formatRM(Math.abs(m.bias)) })}
    </Text>
  );
}

function CandidateBars({ e, metric }: { e: Evaluation; metric: string }) {
  useTheme();
  const { t } = useI18n();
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
                {modelTechName(r.id)}
                {chosen ? ` ${t('acc.selected')}` : ''}
              </Text>
            </View>
            <Bar label={t('acc.validation')} value={r.val} max={max} strong={chosen} />
            {r.test != null ? <Bar label={t('acc.test')} value={r.test} max={max} strong={chosen} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function Bar({ label, value, max, strong }: { label: string; value: number | null; max: number; strong: boolean }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Text style={[styles.muted, { width: 84, fontSize: 12 }]}>{label}</Text>
      <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.track }}>
        {value != null ? (
          <View
            style={{
              width: `${Math.max((value / max) * 100, 2)}%`,
              height: 8,
              borderRadius: 4,
              backgroundColor: strong ? colors.primary : colors.barMuted,
            }}
          />
        ) : null}
      </View>
      <Text style={{ width: 48, textAlign: 'right', fontSize: 13, color: colors.text }}>{pct(value, 1)}</Text>
    </View>
  );
}

function Timeline({ rows }: { rows: { label: string; start: string; end: string; tone: string }[] }) {
  useTheme();
  const ms = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
  const lo = ms(rows[0].start);
  const span = Math.max(ms(rows[rows.length - 1].end) - lo, 1);
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', height: 14, borderRadius: radius.sm, overflow: 'hidden', gap: 2 }}>
        {rows.map((r) => (
          <View key={r.label} style={{ flex: Math.max(ms(r.end) - ms(r.start), 1) / span, backgroundColor: r.tone }} />
        ))}
      </View>
      {rows.map((r) => (
        <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: r.tone }} />
          <Text style={[styles.body, { width: 92 }]}>{r.label}</Text>
          <Text style={[styles.muted, { flex: 1 }]}>
            {formatDate(r.start)} – {formatDate(r.end)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
      <Text style={[styles.muted, { flexShrink: 0 }]}>{label}</Text>
      <Text style={[styles.body, { flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
}
