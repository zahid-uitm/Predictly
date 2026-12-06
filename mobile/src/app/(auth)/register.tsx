import { useState } from 'react';
import { View } from 'react-native';

import { useRegisterMutation } from '@/api/api';
import { AuthField, AuthHeader, Check, SwitchLink } from '@/components/AuthHeader';
import { TipRow } from '@/components/friendly';
import { GoogleButton } from '@/components/GoogleButton';
import { Banner, Button, Card, Screen } from '@/components/ui';
import { space } from '@/constants/theme';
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

  const longEnough = password.length >= MIN_PASSWORD;
  const canSubmit = businessName.trim() !== '' && email.trim() !== '' && longEnough;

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
      <AuthHeader title={t('auth.registerTitle')} subtitle={t('auth.registerSub')} />
      <Card>
        <AuthField
          label={t('auth.businessName')}
          icon="briefcase"
          value={businessName}
          onChangeText={setBusinessName}
          placeholder={t('auth.businessPlaceholder')}
          autoCapitalize="words"
          returnKeyType="next"
        />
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
        <View style={{ gap: space.sm }}>
          <AuthField
            label={t('auth.password')}
            icon="lock"
            password
            value={password}
            onChangeText={setPassword}
            autoComplete="new-password"
            textContentType="newPassword"
            placeholder={t('auth.passwordHint', { n: MIN_PASSWORD })}
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          <Check ok={longEnough} text={t('auth.passwordHint', { n: MIN_PASSWORD })} />
        </View>
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label={t('auth.create')} onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <GoogleButton />
      <TipRow icon="shield" tone="success" title={t('auth.privateTitle')}>
        {t('auth.privateBody')}
      </TipRow>
      <SwitchLink question={t('auth.haveAccount')} action={t('auth.login')} href="/login" icon="log-in" />
    </Screen>
  );
}
