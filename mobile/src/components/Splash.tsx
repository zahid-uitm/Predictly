import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text } from 'react-native';

import { AnimatedLogo } from '@/components/Logo';
import { colors } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { useReducedMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

/**
 * Start-up screen drawn over the app: the logo builds itself, the name and tagline rise in, then the
 * whole screen fades away once the app is ready (saved session, language and theme loaded).
 */
export function Splash({ ready, onFinish }: { ready: boolean; onFinish: () => void }) {
  useTheme();
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const [logoDone, setLogoDone] = useState(false);
  const words = useState(() => new Animated.Value(0))[0];
  const fade = useState(() => new Animated.Value(1))[0];
  const finish = useRef(onFinish);
  useEffect(() => {
    finish.current = onFinish;
  });

  useEffect(() => {
    if (!logoDone) return;
    const a = Animated.timing(words, {
      toValue: 1,
      duration: reduced ? 0 : 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [logoDone, reduced, words]);

  useEffect(() => {
    if (!logoDone || !ready) return;
    const a = Animated.sequence([
      Animated.delay(reduced ? 0 : 350),
      Animated.timing(fade, { toValue: 0, duration: reduced ? 150 : 280, useNativeDriver: true }),
    ]);
    a.start(({ finished }) => finished && finish.current());
    return () => a.stop();
  }, [logoDone, ready, reduced, fade]);

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', opacity: fade }]}
      accessibilityLabel={t('auth.starting')}
    >
      <AnimatedLogo size={104} delay={60} onDone={() => setLogoDone(true)} />
      <Animated.View
        style={{
          alignItems: 'center',
          marginTop: 20,
          opacity: words,
          transform: [{ translateY: words.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
        }}
      >
        <Text style={{ fontSize: 30, fontWeight: '800', color: colors.text, letterSpacing: 0.3 }}>Predictly</Text>
        <Text style={{ fontSize: 15, color: colors.muted, marginTop: 4 }}>{t('splash.tagline')}</Text>
      </Animated.View>
    </Animated.View>
  );
}
