import { useEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, Path, Rect, type CircleProps, type PathProps, type RectProps } from 'react-native-svg';

import { useReducedMotion } from '@/lib/motion';

/**
 * The Predictly mark: three rising bars (past sales), a line over them that turns dashed (the forecast)
 * and ends in an amber dot (the day being predicted). Brand colours stay the same in light and dark mode.
 */
export const BRAND = { tile: '#0F766E', bar: '#BFE6DE', line: '#FFFFFF', dot: '#F5A524' };

const BASE = 84;
const BARS = [
  { x: 18, h: 16 },
  { x: 35, h: 26 },
  { x: 52, h: 36 },
];
const LINE = 'M24 56 L41 49 L58 35';
const LINE_LEN = 40.4;
/** The forecast part: round dots (zero-length dashes with round caps). */
const DOTS = 'M58 35 L74 23';
const DOT_DASH = '0.01 6.5';

// Animated adds `collapsable` to every component it wraps; on web, SVG shapes would pass it into the page.
function withoutCollapsable<P extends object>(Shape: ComponentType<P>) {
  function Stripped({ collapsable: _drop, ref, ...rest }: P & { collapsable?: boolean; ref?: Ref<unknown> }) {
    return <Shape {...(rest as P)} ref={ref} />;
  }
  return Stripped;
}

const AnimatedRect = Animated.createAnimatedComponent(withoutCollapsable<RectProps>(Rect));
const AnimatedPath = Animated.createAnimatedComponent(withoutCollapsable<PathProps>(Path));
const AnimatedCircle = Animated.createAnimatedComponent(withoutCollapsable<CircleProps>(Circle));

/** Static logo. */
export function Logo({ size = 52 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityLabel="Predictly">
      <Rect width={100} height={100} rx={24} fill={BRAND.tile} />
      {BARS.map((b) => (
        <Rect key={b.x} x={b.x} y={BASE - b.h} width={12} height={b.h} rx={3} fill={BRAND.bar} />
      ))}
      <Path d={LINE} stroke={BRAND.line} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d={DOTS} stroke={BRAND.line} strokeWidth={5} strokeLinecap="round" strokeDasharray={DOT_DASH} fill="none" />
      <Circle cx={74} cy={23} r={7} fill={BRAND.dot} stroke={BRAND.line} strokeWidth={3} />
    </Svg>
  );
}

/**
 * The logo building itself: tile pops in, bars grow, the trend line draws, then the forecast dot appears.
 * About one second; calls onDone at the end. Shows the finished logo straight away when motion is reduced.
 */
export function AnimatedLogo({ size = 96, onDone, delay = 0 }: { size?: number; onDone?: () => void; delay?: number }) {
  const reduced = useReducedMotion();
  const tile = useState(() => new Animated.Value(0))[0];
  const bars = useState(() => BARS.map(() => new Animated.Value(0)))[0];
  const line = useState(() => new Animated.Value(0))[0];
  const dash = useState(() => new Animated.Value(0))[0];
  const dot = useState(() => new Animated.Value(0))[0];
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    const all = [tile, ...bars, line, dash, dot];
    if (reduced) {
      all.forEach((v) => v.setValue(1));
      done.current?.();
      return;
    }
    const t = (v: Animated.Value, duration: number, d = 0) =>
      Animated.timing(v, { toValue: 1, duration, delay: d, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    const pop = (v: Animated.Value, duration: number) =>
      Animated.timing(v, { toValue: 1, duration, easing: Easing.out(Easing.back(1.8)), useNativeDriver: false });
    // About 1.4 s in total: quick enough to show on every start.
    const seq = Animated.sequence([
      Animated.delay(delay),
      pop(tile, 280),
      Animated.stagger(90, bars.map((b) => t(b, 260))),
      t(line, 300),
      t(dash, 140),
      pop(dot, 240),
    ]);
    seq.start(({ finished }) => finished && done.current?.());
    return () => seq.stop();
  }, [reduced, delay, tile, bars, line, dash, dot]);

  const scale = tile.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });

  return (
    <Animated.View style={{ width: size, height: size, opacity: tile, transform: [{ scale }] }}>
      <View accessible accessibilityLabel="Predictly">
        <Svg width={size} height={size} viewBox="0 0 100 100">
          <Rect width={100} height={100} rx={24} fill={BRAND.tile} />
          {BARS.map((b, i) => (
            <AnimatedRect
              key={b.x}
              x={b.x}
              width={12}
              rx={3}
              fill={BRAND.bar}
              y={bars[i].interpolate({ inputRange: [0, 1], outputRange: [BASE, BASE - b.h] })}
              height={bars[i].interpolate({ inputRange: [0, 1], outputRange: [0, b.h] })}
            />
          ))}
          <AnimatedPath
            d={LINE}
            stroke={BRAND.line}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            strokeDasharray={`${LINE_LEN} ${LINE_LEN}`}
            strokeDashoffset={line.interpolate({ inputRange: [0, 1], outputRange: [LINE_LEN, 0] })}
            opacity={line.interpolate({ inputRange: [0, 0.05, 1], outputRange: [0, 1, 1] })}
          />
          <AnimatedPath
            d={DOTS}
            stroke={BRAND.line}
            strokeWidth={5}
            strokeLinecap="round"
            strokeDasharray={DOT_DASH}
            fill="none"
            opacity={dash}
          />
          <AnimatedCircle
            cx={74}
            cy={23}
            r={dot.interpolate({ inputRange: [0, 1], outputRange: [0, 7] })}
            fill={BRAND.dot}
            stroke={BRAND.line}
            strokeWidth={3}
            opacity={dot.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 1, 1] })}
          />
        </Svg>
      </View>
    </Animated.View>
  );
}
