import { Link } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { useLoginMutation } from '@/api/api';
import { AuthHeader } from '@/components/AuthHeader';
import { GoogleButton } from '@/components/GoogleButton';
import { Banner, Button, Card, Field, Screen, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/format';
import { useAppDispatch } from '@/store';
import { startSession } from '@/store/session';
import { useTheme } from '@/theme';

export default function LoginScreen() {
  useTheme();
  const dispatch = useAppDispatch();
  const { t } = useI18n();
  const [login, { isLoading, error }] = useLoginMutation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const canSubmit = email.trim().length > 0 && password.length > 0;

  async function submit() {
    if (!canSubmit) return;
    try {
      const res = await login({ email: email.trim(), password }).unwrap();
      await dispatch(startSession(res.access_token));
    } catch {
      // shown via `error`
    }
  }

  return (
    <Screen>
      <AuthHeader subtitle={t('auth.tagline')} />
      <Card>
        <Field
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          placeholder="you@business.my"
        />
        <Field
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
          returnKeyType="go"
        />
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label={t('auth.login')} onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <GoogleButton />
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        {t('auth.newHere')}{' '}
        <Link href="/register" style={{ color: colors.primary, fontWeight: '600' }}>
          {t('auth.createAccount')}
        </Link>
      </Text>
    </Screen>
  );
}
