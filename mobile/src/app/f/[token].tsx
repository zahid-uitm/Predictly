import Feather from '@expo/vector-icons/Feather';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useFeedbackFormQuery, useSendFeedbackMutation } from '@/api/api';
import { IconBubble } from '@/components/friendly';
import { Logo } from '@/components/Logo';
import { Banner, Button, LanguageSwitch, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { FadeIn, PressableScale } from '@/lib/motion';
import { useTheme } from '@/theme';

const MAX = 1000;
/** Read at render time: colours change with light and dark mode. */
const heading = () => ({ fontSize: 22, fontWeight: '700' as const, color: colors.text, lineHeight: 28 });
const STAR_WORDS = ['fb.star1', 'fb.star2', 'fb.star3', 'fb.star4', 'fb.star5'] as const;

/** The customers' feedback form, opened from the QR code on the table. No sign-in, no name, no contact details. */
export default function FeedbackForm() {
  useTheme();
  const { t } = useI18n();
  const { token = '' } = useLocalSearchParams<{ token: string }>();
  const info = useFeedbackFormQuery(token, { skip: !token });
  const [send, sending] = useSendFeedbackMutation();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [trap, setTrap] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    try {
      await send({ token, rating, comment: comment.trim() || undefined, website: trap || undefined }).unwrap();
      setSent(true);
    } catch (err) {
      const status = (err as { status?: number }).status;
      setError(t(status === 429 ? 'fb.tooMany' : status === 410 ? 'fb.paused' : status === 404 ? 'fb.notFound' : 'fb.failed'));
    }
  }

  const missing = info.isError && (info.error as { status?: number }).status === 404;
  const name = info.data?.business_name ?? '';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <Stack.Screen options={{ title: name ? t('fb.tabTitle', { name }) : 'Predictly' }} />
      <ScrollView contentContainerStyle={{ padding: space.lg, alignItems: 'center' }} keyboardShouldPersistTaps="handled">
        <View style={{ width: '100%', maxWidth: 480, gap: space.lg }}>
          <View style={{ alignSelf: 'flex-end' }}>
            <LanguageSwitch />
          </View>

          {missing ? (
            <Card>
              <View style={{ alignSelf: 'center' }}>
                <IconBubble icon="link-2" tone="muted" size={48} />
              </View>
              <Text style={heading()}>{t('fb.notFoundTitle')}</Text>
              <Text style={styles.muted}>{t('fb.notFound')}</Text>
            </Card>
          ) : info.isError ? (
            <Banner tone="error">{t('fb.failed')}</Banner>
          ) : !info.data ? (
            <Text style={[styles.muted, { textAlign: 'center' }]}>{t('fb.loading')}</Text>
          ) : !info.data.active ? (
            <Card>
              <Text style={heading()}>{name}</Text>
              <Text style={styles.muted}>{t('fb.paused')}</Text>
            </Card>
          ) : sent ? (
            <FadeIn>
              <Card>
                <View style={{ alignSelf: 'center' }}>
                  <IconBubble icon="heart" tone="success" size={56} pop />
                </View>
                <Text style={[heading(), { textAlign: 'center' }]}>{t('fb.thanks')}</Text>
                <Text style={[styles.body, { textAlign: 'center' }]}>{t('fb.thanksNote', { name })}</Text>
              </Card>
            </FadeIn>
          ) : (
            <Card>
              <Text style={[styles.muted, { textAlign: 'center' }]}>{name}</Text>
              <Text style={[heading(), { textAlign: 'center' }]}>{t('fb.ask')}</Text>

              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.sm }} accessibilityRole="radiogroup">
                {[1, 2, 3, 4, 5].map((n) => (
                  <PressableScale
                    key={n}
                    onPress={() => setRating(n)}
                    accessibilityRole="button"
                    accessibilityLabel={t(STAR_WORDS[n - 1])}
                    style={{ padding: 4 }}
                  >
                    <Text style={{ fontSize: 42, color: n <= rating ? colors.accent : colors.border }}>★</Text>
                  </PressableScale>
                ))}
              </View>
              <Text style={[styles.body, { textAlign: 'center', minHeight: 22, fontWeight: '600' }]}>
                {rating ? t(STAR_WORDS[rating - 1]) : t('fb.tapStars')}
              </Text>

              <View style={{ gap: space.xs }}>
                <Text style={styles.label}>{rating && rating <= 3 ? t('fb.commentLow') : t('fb.comment')}</Text>
                <TextInput
                  value={comment}
                  onChangeText={(v) => setComment(v.slice(0, MAX))}
                  multiline
                  placeholder={t('fb.commentHint')}
                  placeholderTextColor={colors.muted}
                  style={{
                    minHeight: 110,
                    textAlignVertical: 'top',
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: radius.md,
                    padding: space.md,
                    color: colors.text,
                    backgroundColor: colors.bg,
                    fontSize: 16,
                  }}
                />
                <Text style={[styles.muted, { textAlign: 'right', fontSize: 12 }]}>{`${comment.length}/${MAX}`}</Text>
              </View>

              {/* Left empty by people (it cannot be seen); simple bots fill every field in. */}
              <TextInput
                value={trap}
                onChangeText={setTrap}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                {...(Platform.OS === 'web' ? { tabIndex: -1 as const, autoComplete: 'off' as const } : {})}
                style={{ position: 'absolute', left: -10000, width: 1, height: 1, opacity: 0 }}
              />

              {error ? <Banner tone="error">{error}</Banner> : null}
              <Button label={t('fb.send')} onPress={submit} disabled={!rating || sending.isLoading} loading={sending.isLoading} />
              <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
                <Feather name="shield" size={15} color={colors.success} style={{ marginTop: 2 }} />
                <Text style={[styles.muted, { flex: 1 }]}>{t('fb.privacy')}</Text>
              </View>
            </Card>
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, opacity: 0.8 }}>
            <Logo size={20} />
            <Text style={[styles.muted, { fontSize: 12 }]}>{t('fb.powered')}</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        padding: space.lg,
        gap: space.md,
        alignItems: 'stretch',
      }}
    >
      {children}
    </View>
  );
}
