import Feather from '@expo/vector-icons/Feather';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';

import { colors } from '@/constants/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];

function icon(name: IconName) {
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Feather name={name} color={color as string} size={size} />;
  }
  return TabIcon;
}

export default function AppTabs() {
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
      <Tabs.Screen name="index" options={{ title: 'Dashboard', tabBarIcon: icon('bar-chart-2') }} />
      <Tabs.Screen name="forecast" options={{ title: 'Forecast', tabBarIcon: icon('trending-up') }} />
      <Tabs.Screen name="products" options={{ title: 'Products', tabBarIcon: icon('shopping-bag') }} />
      <Tabs.Screen name="import" options={{ title: 'Import', tabBarIcon: icon('upload') }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: icon('user') }} />
    </Tabs>
  );
}
