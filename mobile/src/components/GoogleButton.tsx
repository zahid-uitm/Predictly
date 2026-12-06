import AntDesign from '@expo/vector-icons/AntDesign';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { useGoogleLoginMutation } from '@/api/api';
import { Banner, Button, Card, Field, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/format';
import { getGoogleIdToken, googleSignInAvailable } from '@/lib/googleSignIn';
import { PressableScale } from '@/lib/motion';
import { useAppDispatch } from '@/store';
import { startSession } from '@/store/session';
import { useTheme } from '@/theme';

function needsBusinessName(err: unknown): boolean {
  return (err as { status?: unknown; data?: { detail?: unknown } } | undefined)?.data?.detail === 'business_name_required';
}

/**
 * "or" divider plus a "Continue with Google" button. A Google account that is new to Predictly is asked for its
 * business name once, then the account is created. Renders nothing where Google sign-in is not available.
 */
export function GoogleButton() {
  useTheme();
  const { t } = useI18n();
  const dispatch = useAppDispatch();
  const [googleLogin, { isLoading }] = useGoogleLoginMutation();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [business, setBusiness] = useState('');

  if (!googleSignInAvailable) return null;
  const busy = picking || isLoading;

  async function finish(idToken: string, businessName?: string) {
    try {
      const res = await googleLogin({ id_token: idToken, business_name: businessName }).unwrap();
      await dispatch(startSession(res.access_token));
    } catch (err) {
      if (needsBusinessName(err)) setPendingToken(idToken);
      else setError(errorMessage(err));
    }
  }

  async function start() {
    setError(null);
    setPendingToken(null);
    setPicking(true);
    let token: string | null = null;
    try {
      token = await getGoogleIdToken();
    } catch {
      setError(t('google.failed'));
    } finally {
      setPicking(false);
    }
    if (token) await finish(token);
  }

  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        <Text style={styles.muted}>{t('google.or')}</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      </View>

      {pendingToken ? (
        <Card>
          <Text style={[styles.body, { fontWeight: '700' }]}>{t('google.almostTitle')}</Text>
          <Text style={styles.muted}>{t('google.almostBody')}</Text>
          <Field
            label={t('auth.businessName')}
            value={business}
            onChangeText={setBusiness}
            placeholder={t('auth.businessPlaceholder')}
            autoFocus
            returnKeyType="go"
            onSubmitEditing={() => business.trim() && finish(pendingToken, business.trim())}
          />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button
            label={t('auth.create')}
            onPress={() => finish(pendingToken, business.trim())}
            loading={isLoading}
            disabled={!business.trim()}
          />
          <Button label={t('google.cancel')} variant="ghost" onPress={() => setPendingToken(null)} />
        </Card>
      ) : (
        <>
          <PressableScale
            onPress={start}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('google.continue')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: space.sm,
              minHeight: 48,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.card,
              opacity: busy ? 0.7 : 1,
            }}
          >
            {busy ? <ActivityIndicator color={colors.primary} /> : <AntDesign name="google" size={18} color="#4285F4" />}
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{t('google.continue')}</Text>
          </PressableScale>
          {error ? <Banner tone="error">{error}</Banner> : null}
        </>
      )}
    </View>
  );
}
