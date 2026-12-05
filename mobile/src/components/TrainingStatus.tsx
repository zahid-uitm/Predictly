import Feather from '@expo/vector-icons/Feather';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, View, type LayoutChangeEvent } from 'react-native';

import { predictlyApi, useTrainingStatusQuery } from '@/api/api';
import type { TrainingJob } from '@/api/types';
import { styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate } from '@/lib/format';
import { useReducedMotion } from '@/lib/motion';
import { serverMessage } from '@/lib/serverText';
import { useAppDispatch } from '@/store';
import { useTheme } from '@/theme';

const POLL_MS = 3000;

/** Shows the latest model-training job and polls while it is queued or running. */
export function TrainingStatus({ compact = false }: { compact?: boolean }) {
  useTheme();
  const { t } = useI18n();
  // Poll only while the cached job is still queued/running; polling stops once it settles.
  const { data: cached } = predictlyApi.endpoints.trainingStatus.useQueryState();
  const active = cached?.status === 'queued' || cached?.status === 'running';
  const { data: job, error } = useTrainingStatusQuery(undefined, {
    pollingInterval: active ? POLL_MS : 0,
    refetchOnMountOrArgChange: true,
  });

  // When a job finishes, refresh everything derived from the active model (forecast, accuracy, drivers),
  // and celebrate briefly if we watched it finish.
  const dispatch = useAppDispatch();
  const status = job?.status;
  const [seenStatus, setSeenStatus] = useState(status);
  const [justDone, setJustDone] = useState(false);
  if (status !== seenStatus) {
    setSeenStatus(status);
    if ((seenStatus === 'queued' || seenStatus === 'running') && status === 'ready') setJustDone(true);
  }
  const prev = useRef(status);
  useEffect(() => {
    const was = prev.current;
    prev.current = status;
    if ((was === 'queued' || was === 'running') && (status === 'ready' || status === 'failed')) {
      dispatch(predictlyApi.util.invalidateTags(['Model']));
    }
  }, [status, dispatch]);

  if (!job) {
    if (error && 'status' in error && error.status === 404 && !compact) {
      return <Text style={styles.muted}>{t('train.none')}</Text>;
    }
    return null;
  }

  if (job.status === 'queued' || job.status === 'running') return <Learning job={job} compact={compact} />;

  if (job.status === 'ready') {
    return (
      <Status bg={colors.successSoft} fg={colors.success} icon="check-circle" pop={justDone}>
        {justDone ? `${t('train.justDone')} ` : ''}
        {t('train.ready', { date: formatDate(job.finished_at ?? job.created_at) })}
      </Status>
    );
  }

  return (
    <Status bg={colors.warningSoft} fg={colors.warning} icon="alert-circle">
      {t('train.failed', { reason: job.error ? serverMessage(job.error) : '' }).trim()}
    </Status>
  );
}

function Status({
  bg,
  fg,
  icon,
  pop = false,
  children,
}: {
  bg: string;
  fg: string;
  icon: React.ComponentProps<typeof Feather>['name'];
  pop?: boolean;
  children: React.ReactNode;
}) {
  useTheme();
  const reduced = useReducedMotion();
  const scale = useState(() => new Animated.Value(pop && !reduced ? 0 : 1))[0];
  useEffect(() => {
    if (!pop || reduced) return;
    Animated.spring(scale, { toValue: 1, friction: 4, tension: 140, useNativeDriver: true }).start();
  }, [pop, reduced, scale]);
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: bg, borderRadius: radius.md, padding: space.md }}
      accessibilityLiveRegion="polite"
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Feather name={icon} size={pop ? 22 : 18} color={fg} />
      </Animated.View>
      <Text style={{ color: fg, fontSize: 14, lineHeight: 20, flex: 1 }}>{children}</Text>
    </View>
  );
}

/** Server timestamps are UTC; older ones carry no zone marker. */
function startedAt(job: TrainingJob, fallback: number, now: number): number {
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(job.created_at) ? job.created_at : `${job.created_at}Z`;
  const ms = Date.parse(iso);
  const age = now - ms;
  return Number.isFinite(ms) && age >= 0 && age < 60 * 60 * 1000 ? ms : fallback;
}

function useElapsed(job: TrainingJob): string {
  const [first] = useState(() => Date.now());
  const [now, setNow] = useState(first);
  const start = startedAt(job, first, now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.round((now - start) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** While Predictly learns: moving bars, a sliding progress strip and a running timer. */
function Learning({ job, compact }: { job: TrainingJob; compact: boolean }) {
  useTheme();
  const { t } = useI18n();
  const elapsed = useElapsed(job);
  return (
    <View
      style={{ backgroundColor: colors.primarySoft, borderRadius: radius.md, padding: space.md, gap: space.sm }}
      accessibilityLiveRegion="polite"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <ThinkingBars />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.primary, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>
            {job.status === 'queued' ? t('train.queued') : t('train.running')}
          </Text>
          <Text style={{ color: colors.primary, fontSize: 12, opacity: 0.8 }}>{t('train.elapsed', { time: elapsed })}</Text>
        </View>
      </View>
      <SlidingStrip />
      {!compact ? <Text style={{ color: colors.primary, fontSize: 13, lineHeight: 19, opacity: 0.9 }}>{t('train.explain')}</Text> : null}
    </View>
  );
}

const BAR_COUNT = 4;

/** Four bars rising and falling out of step, like a chart being worked out. */
function ThinkingBars() {
  useTheme();
  const reduced = useReducedMotion();
  const vals = useState(() => Array.from({ length: BAR_COUNT }, () => new Animated.Value(0.4)))[0];
  useEffect(() => {
    if (reduced) return;
    const loops = vals.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 140),
          Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.timing(v, { toValue: 0.35, duration: 420, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.delay((BAR_COUNT - 1 - i) * 140),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [reduced, vals]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 28, width: 30 }}>
      {vals.map((v, i) => (
        <Animated.View
          key={i}
          style={{
            width: 5,
            height: 28,
            borderRadius: 2,
            backgroundColor: i === BAR_COUNT - 1 ? colors.accent : colors.primary,
            transform: [{ translateY: 14 }, { scaleY: v }, { translateY: -14 }],
          }}
        />
      ))}
    </View>
  );
}

/** An indeterminate progress strip: the job reports no percentage, so this shows activity, not progress. */
function SlidingStrip() {
  useTheme();
  const reduced = useReducedMotion();
  const [w, setW] = useState(0);
  const x = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (reduced || w === 0) return;
    const loop = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, w, x]);
  const seg = Math.max(w * 0.35, 40);
  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      style={{ height: 6, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' }}
    >
      <Animated.View
        style={{
          width: reduced ? '100%' : seg,
          height: 6,
          borderRadius: 3,
          backgroundColor: colors.primary,
          opacity: reduced ? 0.5 : 1,
          transform: reduced ? [] : [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-seg, w] }) }],
        }}
      />
    </View>
  );
}
