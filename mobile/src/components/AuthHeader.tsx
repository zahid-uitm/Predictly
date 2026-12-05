import { Text, View } from 'react-native';

import { AnimatedLogo } from '@/components/Logo';
import { LanguageSwitch, styles } from '@/components/ui';
import { space } from '@/constants/theme';
import { FadeIn } from '@/lib/motion';
import { useTheme } from '@/theme';

export function AuthHeader({ subtitle }: { subtitle: string }) {
  useTheme();
  return (
    <View style={{ gap: space.md, marginTop: space.lg, marginBottom: space.sm }}>
      <LanguageSwitch />
      <View style={{ marginTop: space.md }}>
        <AnimatedLogo size={60} delay={150} />
      </View>
      <FadeIn delay={250} style={{ gap: space.md }}>
        <Text style={styles.title}>Predictly</Text>
        <Text style={styles.body}>{subtitle}</Text>
      </FadeIn>
    </View>
  );
}
