import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';

import { Loading } from '@/components/ui';
import { I18nProvider, useI18n } from '@/i18n';
import { colors } from '@/constants/theme';
import { store, useAppDispatch, useAppSelector } from '@/store';
import { restoreSession } from '@/store/session';

function RootNavigator() {
  const dispatch = useAppDispatch();
  const status = useAppSelector((s) => s.auth.status);
  const { ready, t } = useI18n();

  useEffect(() => {
    dispatch(restoreSession());
  }, [dispatch]);

  if (status === 'loading' || !ready) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <Loading label={t('auth.starting')} />
      </View>
    );
  }

  const signedIn = status === 'signedIn';
  // Client-side gating only; the API enforces auth and per-business isolation.
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <Provider store={store}>
      <I18nProvider>
        <SafeAreaProvider>
          <StatusBar style="dark" />
          <RootNavigator />
        </SafeAreaProvider>
      </I18nProvider>
    </Provider>
  );
}
