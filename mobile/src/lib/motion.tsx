import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, type StyleProp, type ViewStyle } from 'react-native';

/** True when the phone asks for less motion; animations then jump straight to their end state. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setReduced(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** Style for an Animated.View that fades and rises in once, when first shown. */
export function useAppear(delay = 0) {
  const reduced = useReducedMotion();
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration: 320, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [v, delay, reduced]);
  return { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] };
}

/** Fades and slides its children in once, when first shown. */
export function FadeIn({
  children,
  delay = 0,
  style,
}: {
  children: ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration: 320, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [v, delay, reduced]);
  return (
    <Animated.View
      style={[
        style,
        { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** A number that counts up to its value (and eases to new values), shown through `format`. */
export function useCountUp(value: number | null | undefined, duration = 700): number | null {
  const reduced = useReducedMotion();
  const anim = useState(() => new Animated.Value(0))[0];
  const [shown, setShown] = useState(0);
  const missing = value == null || Number.isNaN(value);

  useEffect(() => {
    if (value == null || Number.isNaN(value)) return;
    if (reduced) {
      anim.setValue(value);
      return;
    }
    const id = anim.addListener(({ value: v }) => setShown(v));
    const a = Animated.timing(anim, { toValue: value, duration, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    a.start(({ finished }) => finished && setShown(value));
    return () => {
      a.stop();
      anim.removeListener(id);
    };
  }, [value, duration, reduced, anim]);

  if (missing) return null;
  return reduced ? value : shown;
}

/**
 * 0 → 1 once, when first shown (for bars that grow). Not on the native driver, so it can drive widths and
 * heights. Jumps straight to 1 when the phone asks for less motion.
 */
export function useGrow(delay = 0, duration = 650): Animated.Value {
  const reduced = useReducedMotion();
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [v, delay, duration, reduced]);
  return v;
}

/** A Pressable that sinks a little under the finger, so taps feel answered. */
export function PressableScale({
  children,
  onPress,
  style,
  containerStyle,
  disabled,
  accessibilityLabel,
  accessibilityRole = 'button',
}: {
  children: ReactNode;
  onPress?: () => void;
  /** Layout of the content (gap, alignItems, padding…). */
  style?: StyleProp<ViewStyle>;
  /** Layout of the pressable itself in its parent (flex: 1…). */
  containerStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link';
}) {
  const reduced = useReducedMotion();
  const scale = useState(() => new Animated.Value(1))[0];
  const to = (v: number) =>
    Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: v === 1 ? 6 : 0 }).start();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      accessibilityRole={onPress ? accessibilityRole : undefined}
      accessibilityLabel={accessibilityLabel}
      onPressIn={() => !reduced && to(0.96)}
      onPressOut={() => !reduced && to(1)}
      style={containerStyle}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}
