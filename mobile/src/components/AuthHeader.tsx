import Feather from '@expo/vector-icons/Feather';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, TextInput, View, type TextInputProps } from 'react-native';

import { IconBubble } from '@/components/friendly';
import { AnimatedLogo } from '@/components/Logo';
import { LanguageSwitch, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { FadeIn, PressableScale } from '@/lib/motion';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];

/** Top of the login and sign-up screens: language, the animated logo, a friendly title and one line under it. */
export function AuthHeader({ title, subtitle }: { title: string; subtitle: string }) {
  useTheme();
  return (
    <View style={{ gap: space.md, marginTop: space.lg, marginBottom: space.xs }}>
      <LanguageSwitch />
      <View style={{ alignItems: 'center', marginTop: space.lg }}>
        <AnimatedLogo size={72} delay={150} />
      </View>
      <FadeIn delay={250} style={{ alignItems: 'center', gap: space.xs }}>
        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.primary, letterSpacing: 0.4 }}>Predictly</Text>
        <Text style={[styles.title, { textAlign: 'center' }]}>{title}</Text>
        <Text style={[styles.muted, { textAlign: 'center', fontSize: 15, paddingHorizontal: space.md }]}>{subtitle}</Text>
      </FadeIn>
    </View>
  );
}

/** Three things the app does for the owner, as small icon cards under the header. */
export function Benefits() {
  useTheme();
  const { t } = useI18n();
  const items: { icon: IconName; tone: 'primary' | 'accent' | 'success'; text: string }[] = [
    { icon: 'trending-up', tone: 'primary', text: t('auth.benefitSales') },
    { icon: 'calendar', tone: 'accent', text: t('auth.benefitPlan') },
    { icon: 'award', tone: 'success', text: t('auth.benefitBest') },
  ];
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {items.map((it, i) => (
        <FadeIn
          key={it.icon}
          delay={350 + i * 100}
          style={{
            flex: 1,
            alignItems: 'center',
            gap: 6,
            backgroundColor: colors.card,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: colors.border,
            paddingVertical: space.md,
            paddingHorizontal: space.xs,
          }}
        >
          <IconBubble icon={it.icon} tone={it.tone} size={34} />
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text, textAlign: 'center', lineHeight: 16 }}>{it.text}</Text>
        </FadeIn>
      ))}
    </View>
  );
}

/** A text box with an icon in front; password boxes get a show/hide eye. */
export function AuthField({
  label,
  icon,
  password = false,
  ...props
}: TextInputProps & { label: string; icon: IconName; password?: boolean }) {
  useTheme();
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 50,
          borderWidth: focused ? 2 : 1,
          borderColor: focused ? colors.primary : colors.border,
          borderRadius: radius.md,
          paddingHorizontal: focused ? space.md - 1 : space.md,
          backgroundColor: colors.card,
          gap: space.sm,
        }}
      >
        <Feather name={icon} size={18} color={focused ? colors.primary : colors.muted} />
        <TextInput
          placeholderTextColor={colors.muted}
          style={{ flex: 1, fontSize: 16, color: colors.text, paddingVertical: 12 }}
          secureTextEntry={password && !shown}
          accessibilityLabel={label}
          {...props}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
        />
        {password ? (
          <Pressable
            onPress={() => setShown((v) => !v)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={shown ? t('auth.hidePassword') : t('auth.showPassword')}
          >
            <Feather name={shown ? 'eye-off' : 'eye'} size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** "8+ characters" style checks that tick green as the owner types. */
export function Check({ ok, text }: { ok: boolean; text: string }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Feather name={ok ? 'check-circle' : 'circle'} size={15} color={ok ? colors.success : colors.muted} />
      <Text style={{ fontSize: 13, color: ok ? colors.success : colors.muted, fontWeight: ok ? '600' : '400' }}>{text}</Text>
    </View>
  );
}

/** Bottom link to the other screen ("New here? Create an account"), as a full-width tappable card. */
export function SwitchLink({ question, action, href, icon }: { question: string; action: string; href: Href; icon: IconName }) {
  useTheme();
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={`${question} ${action}`}
      onPress={() => router.replace(href)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        backgroundColor: colors.primarySoft,
        borderRadius: radius.md,
        padding: space.md,
      }}
    >
      <IconBubble icon={icon} size={36} />
      <View style={{ flex: 1 }}>
        <Text style={styles.muted}>{question}</Text>
        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.primary }}>{action}</Text>
      </View>
      <Feather name="chevron-right" size={18} color={colors.primary} />
    </PressableScale>
  );
}
