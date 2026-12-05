import { Link } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { useRegisterMutation } from '@/api/api';
import { AuthHeader } from '@/components/AuthHeader';
import { Banner, Button, Card, Field, Screen, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { errorMessage } from '@/lib/format';
import { useAppDispatch } from '@/store';
import { startSession } from '@/store/session';

const MIN_PASSWORD = 8; // matches backend RegisterRequest

export default function RegisterScreen() {
  const dispatch = useAppDispatch();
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
      <AuthHeader subtitle="Set up your business. Your sales data is only visible to your account." />
      <Card>
        <Field label="Business name" value={businessName} onChangeText={setBusinessName} placeholder="Kopi Corner" />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          placeholder="you@business.my"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          placeholder={`At least ${MIN_PASSWORD} characters`}
          onSubmitEditing={submit}
        />
        {passwordTooShort ? <Text style={styles.muted}>Use at least {MIN_PASSWORD} characters.</Text> : null}
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label="Create account" onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        Already have an account?{' '}
        <Link href="/login" style={{ color: colors.primary, fontWeight: '600' }}>
          Log in
        </Link>
      </Text>
    </Screen>
  );
}
