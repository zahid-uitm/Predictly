import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import type { Drift } from '@/api/types';
import { Bullet, Button, Card, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate } from '@/lib/format';
import { useTheme } from '@/theme';

/**
 * Shown when sales after the last upload fell outside the ranges the previous forecast expected
 * (backend/app/ml/drift.py). Offers the two honest readings: a one-off to mark, or a lasting change.
 */
export function DriftNotice({ drift }: { drift?: Drift | null }) {
  useTheme();
  const { t } = useI18n();
  if (!drift || drift.status !== 'drift') return null;
  const lower = drift.direction === 'lower';
  return (
    <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Feather name="alert-triangle" size={18} color={colors.warning} />
        <Text style={[styles.cardTitle, { flex: 1 }]}>{t(lower ? 'drift.titleLower' : 'drift.titleHigher')}</Text>
      </View>
      <Text style={styles.body}>
        {t('drift.body', {
          n: drift.outside,
          m: drift.days_checked,
          start: formatDate(drift.start, false),
          end: formatDate(drift.end),
          pct: `${Math.abs(Math.round(drift.gap_pct))}%`,
          dir: t(lower ? 'drift.lower' : 'drift.higher'),
        })}
      </Text>
      <Bullet icon="calendar">{t('drift.oneOff')}</Bullet>
      <Bullet icon={lower ? 'trending-down' : 'trending-up'}>{t('drift.lasting')}</Bullet>
      <Button
        label={t('drift.mark')}
        variant="secondary"
        onPress={() => router.push({ pathname: '/periods', params: { start: drift.start, end: drift.end } })}
      />
    </Card>
  );
}
