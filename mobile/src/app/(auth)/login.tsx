import { useState } from 'react';

import { useLoginMutation } from '@/api/api';
import { AuthField, AuthHeader, Benefits, SwitchLink } from '@/components/AuthHeader';
import { GoogleButton } from '@/components/GoogleButton';
import { Banner, Button, Card, Screen } from '@/components/ui';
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
      <AuthHeader title={t('auth.welcomeBack')} subtitle={t('auth.tagline')} />
      <Benefits />
      <Card>
        <AuthField
          label={t('auth.email')}
          icon="mail"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          placeholder="you@business.my"
          returnKeyType="next"
        />
        <AuthField
          label={t('auth.password')}
          icon="lock"
          password
          value={password}
          onChangeText={setPassword}
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
          returnKeyType="go"
        />
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label={t('auth.login')} onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <GoogleButton />
      <SwitchLink question={t('auth.newHere')} action={t('auth.createAccount')} href="/register" icon="user-plus" />
    </Screen>
  );
}
