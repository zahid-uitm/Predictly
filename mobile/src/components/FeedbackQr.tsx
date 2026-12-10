import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Linking, Platform, Share, Text, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { useFeedbackLinkQuery, useNewFeedbackLinkMutation, useSetFeedbackActiveMutation } from '@/api/api';
import { IconBubble, Pill } from '@/components/friendly';
import { Banner, Button, Card, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { API_URL } from '@/lib/config';
import { errorMessage, formatDate, formatNumber } from '@/lib/format';
import { useTheme } from '@/theme';

/** The business's own feedback form: its QR code for the tables, the link, and controls against unwanted answers. */
export function FeedbackQr() {
  useTheme();
  const { t } = useI18n();
  const link = useFeedbackLinkQuery();
  const [renew, renewing] = useNewFeedbackLinkMutation();
  const [setActive, toggling] = useSetFeedbackActiveMutation();
  const [askNew, setAskNew] = useState(false);
  const [shared, setShared] = useState(false);
  const d = link.data;

  async function share() {
    if (!d) return;
    if (Platform.OS === 'web') {
      // Not every browser can share: copy the link instead.
      await globalThis.navigator?.clipboard?.writeText(d.url).catch(() => undefined);
      setShared(true);
      return;
    }
    await Share.share({ message: t('fbo.shareMessage', { url: d.url }) }).catch(() => undefined);
  }

  return (
    <Card title={t('fbo.title')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon="smartphone" tone="primary" size={44} />
        <Text style={[styles.body, { flex: 1 }]}>{t('fbo.intro')}</Text>
      </View>
      {link.error ? <Banner tone="error">{errorMessage(link.error)}</Banner> : null}
      {d ? (
        <>
          <View style={{ alignItems: 'center', gap: space.sm }}>
            <View style={{ padding: space.sm, backgroundColor: '#FFFFFF', borderRadius: radius.md, opacity: d.active ? 1 : 0.35 }}>
              <SvgXml xml={d.qr_svg} width={180} height={180} />
            </View>
            <Text selectable style={[styles.muted, { textAlign: 'center' }]}>
              {d.url}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' }}>
              <Pill
                icon={d.active ? 'check-circle' : 'pause-circle'}
                tone={d.active ? 'success' : 'warning'}
                text={d.active ? t('fbo.on') : t('fbo.off')}
              />
              <Pill
                icon="message-square"
                text={
                  d.answers
                    ? t('fbo.answers', { n: formatNumber(d.answers), date: formatDate(d.last_answer) })
                    : t('fbo.noAnswers')
                }
              />
            </View>
          </View>

          <Button label={t('fbo.poster')} onPress={() => void Linking.openURL(`${API_URL}${d.poster_url}`)} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button label={shared ? t('fbo.copied') : Platform.OS === 'web' ? t('fbo.copy') : t('fbo.share')} variant="secondary" onPress={share} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label={t('fbo.open')} variant="secondary" onPress={() => void Linking.openURL(d.url)} />
            </View>
          </View>

          {d.url.includes('localhost') ? <Banner tone="info">{t('fbo.localhost')}</Banner> : null}

          <View style={{ gap: space.sm, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text style={[styles.label, { fontWeight: '700' }]}>{t('fbo.unwanted')}</Text>
            <Text style={styles.muted}>{t('fbo.unwantedNote')}</Text>
            <Button
              label={d.active ? t('fbo.pause') : t('fbo.resume')}
              variant="secondary"
              onPress={() => void setActive(!d.active)}
              loading={toggling.isLoading}
            />
            {askNew ? (
              <View style={{ gap: space.sm, backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: space.md }}>
                <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
                  <Feather name="alert-triangle" size={16} color={colors.warning} style={{ marginTop: 2 }} />
                  <Text style={[styles.body, { flex: 1 }]}>{t('fbo.newAsk')}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <Button label={t('google.cancel')} variant="secondary" onPress={() => setAskNew(false)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={t('fbo.newYes')}
                      onPress={async () => {
                        await renew().unwrap().catch(() => undefined);
                        setAskNew(false);
                        setShared(false);
                      }}
                      loading={renewing.isLoading}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <Button label={t('fbo.new')} variant="ghost" onPress={() => setAskNew(true)} />
            )}
          </View>
        </>
      ) : null}
    </Card>
  );
}
