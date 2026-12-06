import { Link } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { useRegisterMutation } from '@/api/api';
import { AuthHeader } from '@/components/AuthHeader';
import { GoogleButton } from '@/components/GoogleButton';
import { Banner, Button, Card, Field, Screen, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/format';
import { useAppDispatch } from '@/store';
import { startSession } from '@/store/session';
import { useTheme } from '@/theme';

const MIN_PASSWORD = 8; // matches backend RegisterRequest

export default function RegisterScreen() {
  useTheme();
  const dispatch = useAppDispatch();
  const { t } = useI18n();
  const [register, { isLoading, error }] = useRegisterMutation();
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const passwordTooShort = password.length > 0 && password.length < MIN_PASSWORD;
  const canSubmit = businessName.trim() !== '' && email.trim() !== '' && password.length >= MIN_PASSWORD;

  async function submit() {
    if (!canSubmit) return;
    try {
      const res = await register({ business_name: businessName.trim(), email: email.trim(), password }).unwrap();
      await dispatch(startSession(res.access_token));
    } catch {
      // shown via `error`
    }
  }

  return (
    <Screen>
      <AuthHeader subtitle={t('auth.registerTagline')} />
      <Card>
        <Field label={t('auth.businessName')} value={businessName} onChangeText={setBusinessName} placeholder={t('auth.businessPlaceholder')} />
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
          autoComplete="new-password"
          textContentType="newPassword"
          placeholder={t('auth.passwordHint', { n: MIN_PASSWORD })}
          onSubmitEditing={submit}
        />
        {passwordTooShort ? <Text style={styles.muted}>{t('auth.passwordShort', { n: MIN_PASSWORD })}</Text> : null}
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label={t('auth.create')} onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <GoogleButton />
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        {t('auth.haveAccount')}{' '}
        <Link href="/login" style={{ color: colors.primary, fontWeight: '600' }}>
          {t('auth.login')}
        </Link>
      </Text>
    </Screen>
  );
}
