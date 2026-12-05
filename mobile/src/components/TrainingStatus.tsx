import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { predictlyApi, useTrainingStatusQuery } from '@/api/api';
import { styles } from '@/components/ui';
import { useAppDispatch } from '@/store';
import { colors, radius, space } from '@/constants/theme';
import { formatDate } from '@/lib/format';

const POLL_MS = 3000;

/** Shows the latest model-training job and polls while it is queued or running. */
export function TrainingStatus({ compact = false }: { compact?: boolean }) {
  // Poll only while the cached job is still queued/running; polling stops once it settles.
  const { data: cached } = predictlyApi.endpoints.trainingStatus.useQueryState();
  const active = cached?.status === 'queued' || cached?.status === 'running';
  const { data: job, error } = useTrainingStatusQuery(undefined, {
    pollingInterval: active ? POLL_MS : 0,
    refetchOnMountOrArgChange: true,
  });

  // When a job finishes, refresh everything derived from the active model (forecast, accuracy, drivers).
  const dispatch = useAppDispatch();
  const prev = useRef(job?.status);
  useEffect(() => {
    const was = prev.current;
    prev.current = job?.status;
    if ((was === 'queued' || was === 'running') && (job?.status === 'ready' || job?.status === 'failed')) {
      dispatch(predictlyApi.util.invalidateTags(['Model']));
    }
  }, [job?.status, dispatch]);

  if (!job) {
    if (error && 'status' in error && error.status === 404 && !compact) {
      return <Text style={styles.muted}>No forecasting model yet. Import data to train one.</Text>;
    }
    return null;
  }

  const look = {
    queued: { bg: colors.primarySoft, fg: colors.primary, text: 'Forecast model queued for training…' },
    running: { bg: colors.primarySoft, fg: colors.primary, text: 'Training your forecast model… (usually under a minute)' },
    ready: {
      bg: colors.successSoft,
      fg: colors.success,
      text: `Forecast model ready${job.model_name ? ` (${job.model_name})` : ''}${
        job.finished_at ? `, trained ${formatDate(job.finished_at)}` : ''
      }.`,
    },
    failed: { bg: colors.warningSoft, fg: colors.warning, text: `Model training failed: ${job.error ?? 'unknown error'}` },
  }[job.status];

  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: look.bg, borderRadius: radius.md, padding: space.md }}
      accessibilityLiveRegion="polite"
    >
      {active ? <ActivityIndicator size="small" color={look.fg} /> : null}
      <Text style={{ color: look.fg, fontSize: 14, lineHeight: 20, flex: 1 }}>{look.text}</Text>
    </View>
  );
}
