import { Stack } from 'expo-router';

import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { useTheme } from '@/theme';

/** Signed-in area: the tab bar, plus detail screens pushed on top of it. */
export default function AppStack() {
  useTheme();
  const { t } = useI18n();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.bg },
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text, fontWeight: '600' },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="product/[id]" options={{ title: t('screen.product') }} />
      <Stack.Screen name="model" options={{ title: t('screen.accuracy') }} />
      <Stack.Screen name="day/[date]" options={{ title: t('screen.day') }} />
      <Stack.Screen name="drivers" options={{ title: t('screen.drivers') }} />
      <Stack.Screen name="help" options={{ title: t('screen.help') }} />
      <Stack.Screen name="periods" options={{ title: t('screen.periods') }} />
      <Stack.Screen name="reviews" options={{ title: t('screen.reviews') }} />
    </Stack>
  );
}
