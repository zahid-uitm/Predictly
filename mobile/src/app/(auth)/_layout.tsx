import { Stack } from 'expo-router';

import { colors } from '@/constants/theme';
import { useTheme } from '@/theme';

export default function AuthLayout() {
  useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
