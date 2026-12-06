import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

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
            {busy ? <ActivityIndicator color={colors.primary} /> : <GoogleG size={20} />}
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{t('google.continue')}</Text>
          </PressableScale>
          {error ? <Banner tone="error">{error}</Banner> : null}
        </>
      )}
    </View>
  );
}

/** Google's four-colour "G" mark, as Google's sign-in branding asks for (not tinted). */
function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}
