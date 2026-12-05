import { Link } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { useLoginMutation } from '@/api/api';
import { AuthHeader } from '@/components/AuthHeader';
import { Banner, Button, Card, Field, Screen, styles } from '@/components/ui';
import { colors } from '@/constants/theme';
import { errorMessage } from '@/lib/format';
import { useAppDispatch } from '@/store';
import { startSession } from '@/store/session';

export default function LoginScreen() {
  const dispatch = useAppDispatch();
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
      <AuthHeader subtitle="Sales analytics and forecasting for your F&B business." />
      <Card>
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
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
          returnKeyType="go"
        />
        {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        <Button label="Log in" onPress={submit} loading={isLoading} disabled={!canSubmit} />
      </Card>
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        New to Predictly?{' '}
        <Link href="/register" style={{ color: colors.primary, fontWeight: '600' }}>
          Create a business account
        </Link>
      </Text>
    </Screen>
  );
}
