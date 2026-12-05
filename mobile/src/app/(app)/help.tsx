import Feather from '@expo/vector-icons/Feather';
import { Text, View } from 'react-native';

import { Bullet, Card, Screen, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n, type TKey } from '@/i18n';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];

const SECTIONS: { icon: IconName; title: TKey; body: TKey }[] = [
  { icon: 'info', title: 'help.whatTitle', body: 'help.what' },
  { icon: 'upload', title: 'help.dataTitle', body: 'help.data' },
  { icon: 'trending-up', title: 'help.forecastTitle', body: 'help.forecast' },
  { icon: 'sliders', title: 'help.rangeTitle', body: 'help.range' },
  { icon: 'calendar', title: 'help.driversTitle', body: 'help.drivers' },
  { icon: 'check-circle', title: 'help.accuracyTitle', body: 'help.accuracy' },
];

/** "How Predictly works": a short plain-language guide for owners. */
export default function HelpScreen() {
  useTheme();
  const { t } = useI18n();
  return (
    <Screen edges={['bottom']}>
      {SECTIONS.map((s) => (
        <Card key={s.title}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Feather name={s.icon} size={18} color={colors.primary} />
            <Text style={styles.cardTitle}>{t(s.title)}</Text>
          </View>
          <Text style={styles.body}>{t(s.body)}</Text>
        </Card>
      ))}
      <Card title={t('help.tipsTitle')}>
        <Bullet>{t('help.tip1')}</Bullet>
        <Bullet>{t('help.tip2')}</Bullet>
        <Bullet>{t('help.tip3')}</Bullet>
      </Card>
      <Card title={t('help.limitsTitle')}>
        <Text style={styles.body}>{t('help.limits')}</Text>
      </Card>
    </Screen>
  );
}
