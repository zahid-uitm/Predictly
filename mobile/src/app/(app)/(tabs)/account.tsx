import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useMeQuery } from '@/api/api';
import { ChipChoice, IconBubble, LinkTile, SectionHeader } from '@/components/friendly';
import { Button, Card, LanguageSwitch, Screen, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { API_URL } from '@/lib/config';
import { FadeIn } from '@/lib/motion';
import { useAppDispatch } from '@/store';
import { endSession } from '@/store/session';
import { useTheme, type ThemeMode } from '@/theme';

function initials(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
}

export default function AccountScreen() {
  const { mode, setMode } = useTheme();
  const dispatch = useAppDispatch();
  const { t } = useI18n();
  const { data: me } = useMeQuery();

  return (
    <Screen>
      <Title>{t('acct.title')}</Title>

      <Card>
        <FadeIn style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
          <View
            style={{
              width: 60,
              height: 60,
              borderRadius: 30,
              backgroundColor: colors.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 22, fontWeight: '800', color: colors.onPrimary }}>{initials(me?.business.name)}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.muted}>{t('acct.business')}</Text>
            <Text style={{ fontSize: 20, fontWeight: '800', color: colors.text }} numberOfLines={2}>
              {me?.business.name ?? '–'}
            </Text>
            {me?.email ? (
              <Text style={[styles.muted, { fontSize: 13 }]} numberOfLines={1}>
                {t('acct.signedIn', { email: me.email })}
              </Text>
            ) : null}
          </View>
        </FadeIn>
      </Card>

      <SectionHeader icon="sliders" title={t('acct.setTitle')} subtitle={t('acct.setSub')} />
      <Card>
        <Setting icon="globe" title={t('lang.label')}>
          <LanguageSwitch />
        </Setting>
        <View style={{ height: 1, backgroundColor: colors.border }} />
        <Setting icon="sun" tone="accent" title={t('theme.label')} note={t('theme.note')}>
          <ChipChoice<ThemeMode>
            value={mode}
            onChange={setMode}
            options={[
              { label: t('theme.system'), value: 'system', icon: 'smartphone' },
              { label: t('theme.light'), value: 'light', icon: 'sun' },
              { label: t('theme.dark'), value: 'dark', icon: 'moon' },
            ]}
          />
        </Setting>
      </Card>

      <SectionHeader icon="life-buoy" tone="success" title={t('acct.moreTitle')} subtitle={t('acct.moreSub')} />
      <View style={{ gap: space.sm }}>
        <LinkTile icon="upload-cloud" label={t('acct.uploadTile')} sub={t('acct.uploadNote')} onPress={() => router.navigate('/import')} />
        <LinkTile icon="message-circle" tone="accent" label={t('acct.reviewsTile')} sub={t('acct.reviewsNote')} onPress={() => router.push('/reviews')} />
        <LinkTile
          icon="calendar"
          tone="warning"
          label={t('acct.periodsOpen')}
          sub={t('acct.periodsNote')}
          onPress={() => router.push('/periods')}
        />
        <LinkTile icon="book-open" tone="success" label={t('acct.help')} sub={t('acct.helpNote')} onPress={() => router.push('/help')} />
      </View>

      <View style={{ marginTop: space.md }}>
        <Button label={t('acct.logout')} variant="secondary" onPress={() => dispatch(endSession())} />
      </View>
      <Text style={[styles.muted, { fontSize: 12, textAlign: 'center' }]}>{t('acct.server', { url: API_URL })}</Text>
    </Screen>
  );
}

function Setting({
  icon,
  tone = 'primary',
  title,
  note,
  children,
}: {
  icon: React.ComponentProps<typeof IconBubble>['icon'];
  tone?: React.ComponentProps<typeof IconBubble>['tone'];
  title: string;
  note?: string;
  children: ReactNode;
}) {
  useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon={icon} tone={tone} size={32} />
        <Text style={[styles.body, { fontWeight: '700' }]}>{title}</Text>
      </View>
      {children}
      {note ? <Text style={[styles.muted, { fontSize: 12 }]}>{note}</Text> : null}
    </View>
  );
}
