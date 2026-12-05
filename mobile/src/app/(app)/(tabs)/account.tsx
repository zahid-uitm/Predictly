import { router } from 'expo-router';
import { Text } from 'react-native';

import { useMeQuery } from '@/api/api';
import { Button, Card, LanguageSwitch, LinkRow, Screen, Segmented, Title, styles } from '@/components/ui';
import { useI18n } from '@/i18n';
import { API_URL } from '@/lib/config';
import { useAppDispatch } from '@/store';
import { endSession } from '@/store/session';
import { useTheme, type ThemeMode } from '@/theme';

export default function AccountScreen() {
  const { mode, setMode } = useTheme();
  const dispatch = useAppDispatch();
  const { t } = useI18n();
  const { data: me } = useMeQuery();

  return (
    <Screen>
      <Title>{t('acct.title')}</Title>
      <Card title={t('acct.business')}>
        <Text style={styles.body}>{me?.business.name ?? '–'}</Text>
        <Text style={styles.muted}>{me?.email ?? ''}</Text>
      </Card>
      <Card title={t('lang.label')}>
        <LanguageSwitch />
      </Card>
      <Card title={t('theme.label')}>
        <Segmented<ThemeMode>
          value={mode}
          onChange={setMode}
          options={[
            { label: t('theme.system'), value: 'system' },
            { label: t('theme.light'), value: 'light' },
            { label: t('theme.dark'), value: 'dark' },
          ]}
        />
        <Text style={styles.muted}>{t('theme.note')}</Text>
      </Card>
      <Card title={t('screen.periods')}>
        <Text style={styles.muted}>{t('acct.periodsNote')}</Text>
        <LinkRow label={`${t('acct.periodsOpen')} →`} onPress={() => router.push('/periods')} />
      </Card>
      <Card title={t('acct.help')}>
        <Text style={styles.muted}>{t('acct.helpNote')}</Text>
        <LinkRow label={`${t('acct.help')} →`} onPress={() => router.push('/help')} />
      </Card>
      <Button label={t('acct.logout')} variant="secondary" onPress={() => dispatch(endSession())} />
      <Text style={[styles.muted, { fontSize: 12, textAlign: 'center' }]}>{t('acct.server', { url: API_URL })}</Text>
    </Screen>
  );
}
