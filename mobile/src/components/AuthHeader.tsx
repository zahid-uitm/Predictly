import { Text, View } from 'react-native';

import { LanguageSwitch, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';

export function AuthHeader({ subtitle }: { subtitle: string }) {
  return (
    <View style={{ gap: space.md, marginTop: space.lg, marginBottom: space.sm }}>
      <LanguageSwitch />
      <View
        style={{
          width: 52,
          height: 52,
          borderRadius: radius.md,
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: space.md,
        }}
      >
        <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>P</Text>
      </View>
      <Text style={styles.title}>Predictly</Text>
      <Text style={styles.body}>{subtitle}</Text>
    </View>
  );
}
