import { Stack } from 'expo-router';

import { colors } from '@/constants/theme';

/** Signed-in area: the tab bar, plus detail screens pushed on top of it. */
export default function AppStack() {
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
      <Stack.Screen name="product/[id]" options={{ title: 'Product' }} />
      <Stack.Screen name="model" options={{ title: 'Forecast accuracy' }} />
      <Stack.Screen name="day/[date]" options={{ title: 'Forecast detail' }} />
      <Stack.Screen name="drivers" options={{ title: 'Sales drivers' }} />
    </Stack>
  );
}
