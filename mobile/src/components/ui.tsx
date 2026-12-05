import Feather from '@expo/vector-icons/Feather';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type RefreshControlProps,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, onPaletteChange, radius, space } from '@/constants/theme';
import { useI18n, type Lang } from '@/i18n';
import { FadeIn, useAppear, useReducedMotion } from '@/lib/motion';
import { useTheme } from '@/theme';

export function Screen({
  children,
  refreshControl,
  edges = ['top'],
}: {
  children: ReactNode;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  edges?: ('top' | 'bottom')[];
}) {
  useTheme();
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={refreshControl}
      >
        <View style={styles.column}>{children}</View>
      </ScrollView>
    </SafeAreaView>
  );
}

export function Title({ children, subtitle }: { children: ReactNode; subtitle?: ReactNode }) {
  useTheme();
  return (
    <View style={{ gap: 2 }}>
      <Text style={styles.title}>{children}</Text>
      {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
    </View>
  );
}

export function Card({ children, title, style }: { children: ReactNode; title?: string; style?: StyleProp<ViewStyle> }) {
  useTheme();
  const appear = useAppear();
  return (
    <Animated.View style={[styles.card, style, appear]}>
      {title ? <Text style={styles.cardTitle}>{title}</Text> : null}
      {children}
    </Animated.View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  loading?: boolean;
  disabled?: boolean;
}) {
  useTheme();
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'ghost' && styles.buttonGhost,
        (pressed || off) && { opacity: off ? 0.5 : 0.8 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.onPrimary : colors.primary} />
      ) : (
        <Text style={[styles.buttonText, variant !== 'primary' && { color: colors.primary }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  useTheme();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} style={styles.input} {...props} />
    </View>
  );
}

type Tone = 'error' | 'warning' | 'success' | 'info';

function bannerColors(tone: Tone) {
  return {
    error: { bg: colors.dangerSoft, fg: colors.danger },
    warning: { bg: colors.warningSoft, fg: colors.warning },
    success: { bg: colors.successSoft, fg: colors.success },
    info: { bg: colors.primarySoft, fg: colors.primary },
  }[tone];
}

export function Banner({ tone, children }: { tone: Tone; children: ReactNode }) {
  useTheme();
  const c = bannerColors(tone);
  return (
    <View style={[styles.banner, { backgroundColor: c.bg }]} accessibilityRole="alert">
      <Text style={{ color: c.fg, fontSize: 14, lineHeight: 20 }}>{children}</Text>
    </View>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && styles.segmentActive]}
          >
            <Text style={[styles.segmentText, active && { color: colors.text, fontWeight: '600' }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  useTheme();
  const { t } = useI18n();
  return (
    <View style={{ padding: space.xl, alignItems: 'center', gap: space.sm }}>
      <ActivityIndicator color={colors.primary} />
      <Text style={styles.muted}>{label ?? t('common.loading')}</Text>
    </View>
  );
}

/** A section that starts closed: used for technical details the owner does not need day to day. */
export function Collapsible({
  title,
  hint,
  children,
  initiallyOpen = false,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  initiallyOpen?: boolean;
}) {
  useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const reduced = useReducedMotion();
  const turn = useState(() => new Animated.Value(initiallyOpen ? 1 : 0))[0];
  useEffect(() => {
    Animated.timing(turn, { toValue: open ? 1 : 0, duration: reduced ? 0 : 220, useNativeDriver: true }).start();
  }, [open, reduced, turn]);
  return (
    <View style={[styles.card, { gap: open ? space.lg : 0 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 }, pressed && { opacity: 0.7 }]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.cardTitle}>{title}</Text>
          {hint ? <Text style={styles.muted}>{hint}</Text> : null}
        </View>
        <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}>
          <Feather name="chevron-down" size={22} color={colors.muted} />
        </Animated.View>
      </Pressable>
      {open ? <FadeIn style={{ gap: space.lg }}>{children}</FadeIn> : null}
    </View>
  );
}

/** A tappable line that opens another screen, e.g. "How accurate is this forecast? →". */
export function LinkRow({ label, onPress }: { label: string; onPress: () => void }) {
  useTheme();
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8} style={({ pressed }) => [{ paddingVertical: space.xs }, pressed && { opacity: 0.6 }]}>
      <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** English / Bahasa Melayu switch. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <Segmented<Lang>
      value={lang}
      onChange={setLang}
      options={[
        { label: t('lang.en'), value: 'en' },
        { label: t('lang.ms'), value: 'ms' },
      ]}
    />
  );
}

/** A big figure with a small label, for summaries. */
export function Figure({ label, value, sub, small }: { label: string; value: string; sub?: string; small?: boolean }) {
  useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: 130, gap: 2 }}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={{ fontSize: small ? 17 : 22, fontWeight: '700', color: colors.text }}>{value}</Text>
      {sub ? <Text style={styles.muted}>{sub}</Text> : null}
    </View>
  );
}

/** A short bullet line. */
export function Bullet({ children, icon = 'circle' }: { children: ReactNode; icon?: React.ComponentProps<typeof Feather>['name'] }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
      <Feather name={icon} size={icon === 'circle' ? 8 : 16} color={colors.primary} style={{ marginTop: icon === 'circle' ? 7 : 3 }} />
      <Text style={[styles.body, { flex: 1 }]}>{children}</Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: space.lg, paddingBottom: space.xl * 2 },
  column: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: space.lg },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  muted: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  body: { fontSize: 15, color: colors.text, lineHeight: 22 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  cardTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  buttonPrimary: { backgroundColor: colors.primary },
  buttonSecondary: { backgroundColor: colors.primarySoft },
  buttonGhost: { backgroundColor: 'transparent' },
  buttonText: { color: colors.onPrimary, fontSize: 16, fontWeight: '600' },
  label: { fontSize: 14, fontWeight: '500', color: colors.text },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.card,
  },
  banner: { borderRadius: radius.md, padding: space.md },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.track,
    borderRadius: radius.md,
    padding: 3,
  },
  segment: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  segmentActive: { backgroundColor: colors.card },
  segmentText: { fontSize: 14, color: colors.muted },
});

/** Shared styles, rebuilt from the live palette whenever the theme changes. */
export const styles = makeStyles();
onPaletteChange(() => Object.assign(styles, makeStyles()));

