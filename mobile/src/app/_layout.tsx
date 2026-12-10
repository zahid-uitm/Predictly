import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';

import { Splash } from '@/components/Splash';
import { colors } from '@/constants/theme';
import { I18nProvider, useI18n } from '@/i18n';
import { store, useAppDispatch, useAppSelector } from '@/store';
import { restoreSession } from '@/store/session';
import { ThemeModeProvider, useTheme } from '@/theme';

function RootNavigator() {
  const { scheme, ready: themeReady } = useTheme();
  const dispatch = useAppDispatch();
  const status = useAppSelector((s) => s.auth.status);
  const { ready: langReady } = useI18n();
  const [splashDone, setSplashDone] = useState(false);
  // Customers opening the feedback form from a QR code should see it at once, not the owners' app splash.
  const isFeedbackForm = usePathname().startsWith('/f/');

  useEffect(() => {
    dispatch(restoreSession());
  }, [dispatch]);

  const appReady = status !== 'loading' && langReady && themeReady;
  const signedIn = status === 'signedIn';

  // Headers, tab bar and screen backgrounds of the navigator follow the app's palette.
  const navTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.bg,
        card: colors.card,
        text: colors.text,
        border: colors.border,
        notification: colors.accent,
      },
    };
  }, [scheme]);

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {appReady ? (
          // Client-side gating only; the API enforces auth and per-business isolation.
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="(app)" />
            </Stack.Protected>
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        ) : null}
        {!splashDone && !isFeedbackForm ? <Splash ready={appReady} onFinish={() => setSplashDone(true)} /> : null}
      </View>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <Provider store={store}>
      <ThemeModeProvider>
        <I18nProvider>
          <SafeAreaProvider>
            <RootNavigator />
          </SafeAreaProvider>
        </I18nProvider>
      </ThemeModeProvider>
    </Provider>
  );
}
