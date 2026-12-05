import Feather from '@expo/vector-icons/Feather';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';

import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];

function icon(name: IconName) {
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Feather name={name} color={color as string} size={size} />;
  }
  return TabIcon;
}

export default function AppTabs() {
  useTheme();
  const { t } = useI18n();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tab.home'), tabBarIcon: icon('home') }} />
      <Tabs.Screen name="forecast" options={{ title: t('tab.forecast'), tabBarIcon: icon('trending-up') }} />
      <Tabs.Screen name="products" options={{ title: t('tab.products'), tabBarIcon: icon('shopping-bag') }} />
      <Tabs.Screen name="import" options={{ title: t('tab.upload'), tabBarIcon: icon('upload') }} />
      <Tabs.Screen name="account" options={{ title: t('tab.account'), tabBarIcon: icon('user') }} />
    </Tabs>
  );
}
