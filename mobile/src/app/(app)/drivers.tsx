import { RefreshControl, Text, View } from 'react-native';

import { useDriversQuery, useRetrainMutation } from '@/api/api';
import type { SalesDrivers } from '@/api/types';
import { DivergingBars, signedRM } from '@/components/explain';
import { ShareBars } from '@/components/charts';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Collapsible, Loading, Screen, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatRM, pct0 } from '@/lib/format';
import { modelTechName } from '@/lib/models';
import { factorLabel, weekdayShort } from '@/lib/serverText';
import { useTheme } from '@/theme';

const pctText = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}%`;

export default function DriversScreen() {
  useTheme();
  const { t } = useI18n();
  const q = useDriversQuery();
  const [retrain, retrainState] = useRetrainMutation();
  const raw = q.error && 'data' in q.error ? (q.error.data as { detail?: unknown } | undefined)?.detail : undefined;
  const needsRetrain = typeof raw === 'string' && raw.startsWith('This model was trained before');

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()} tintColor={colors.primary} />
      }
    >
      {q.isLoading ? (
        <Loading label={t('drv.loading')} />
      ) : q.error ? (
        <Card title={t('screen.drivers')}>
          <Banner tone={'status' in q.error && (q.error.status === 404 || q.error.status === 403) ? 'info' : 'error'}>
            {errorMessage(q.error)}
          </Banner>
          {needsRetrain ? (
            <>
              <Button
                label={t('train.update')}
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
  useTheme();
  const { t } = useI18n();
  const events = [...d.events].sort((a, b) => Math.abs(b.avg_effect_rm) - Math.abs(a.avg_effect_rm));
  return (
    <>
      <View style={{ gap: 2 }}>
        <Text style={styles.title}>{t('drv.title')}</Text>
        <Text style={styles.muted}>
          {t('drv.period', {
            start: formatDate(d.window.start),
            end: formatDate(d.window.end),
            days: d.window.days,
            avg: formatRM(d.avg_daily_sales),
          })}
        </Text>
      </View>

      {d.synthetic_data ? <Banner tone="warning">{t('drv.synthetic')}</Banner> : null}

      {d.weekday_effects.length ? (
        <Card title={t('drv.weekday')}>
          <Text style={styles.muted}>{t('drv.weekdayNote')}</Text>
          <DivergingBars
            rows={d.weekday_effects.map((w) => ({
              key: w.day,
              label: weekdayShort(w.day),
              value: w.avg_effect_rm,
              valueText: `${signedRM(w.avg_effect_rm)} (${pctText(w.avg_effect_pct)})`,
            }))}
          />
        </Card>
      ) : null}

      {events.length ? (
        <Card title={t('drv.events')}>
          <Text style={styles.muted}>{t('drv.eventsNote')}</Text>
          <DivergingBars
            rows={events.map((e) => ({
              key: e.key,
              label: factorLabel(e.key, e.label),
              sublabel: `${t('drv.eventDays', { n: e.days })}${e.days < 5 ? ` · ${t('drv.fewDays')}` : ''}`,
              value: e.avg_effect_rm,
              valueText: `${signedRM(e.avg_effect_rm)} (${pctText(e.avg_effect_pct)})`,
            }))}
          />
        </Card>
      ) : null}

      <Card title={t('drv.matters')}>
        <Text style={styles.muted}>{t('drv.mattersNote')}</Text>
        <ShareBars
          rows={d.importance
            .filter((r) => r.share_pct >= 0.5)
            .map((r) => ({
              key: r.key,
              label: factorLabel(r.key, r.label),
              value: `±${formatRM(r.mean_abs_rm)}`,
              share: r.share_pct,
            }))}
        />
      </Card>

      <Card title={t('drv.read')}>
        <Text style={styles.body}>{t('drv.readBody')}</Text>
        <Text style={styles.muted}>{d.is_forecast_model ? t('drv.sameModel') : t('drv.separate')}</Text>
      </Card>

      <Collapsible title={t('common.technical')} hint={t('common.technicalHint')}>
        <Text style={styles.muted}>
          {t('drv.tech', {
            days: d.window.days,
            wape: d.surrogate_validation_wape != null ? t('drv.techWape', { pct: pct0(d.surrogate_validation_wape * 100) }) : '',
            model: d.model,
          })}
        </Text>
        <Text style={styles.muted}>
          {t('fc.method', { name: modelTechName(d.forecast_model) })}
        </Text>
      </Collapsible>
    </>
  );
}
