import Feather from '@expo/vector-icons/Feather';
import { ActivityIndicator, Text, View } from 'react-native';

import type { ImportIssue, PickedFile } from '@/api/types';
import { IconBubble } from '@/components/friendly';
import { styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatNumber } from '@/lib/format';
import { FadeIn, PressableScale } from '@/lib/motion';
import { issueMessage } from '@/lib/serverText';
import { useTheme } from '@/theme';

/** Pieces shared by the screens that upload a file: sales (Upload tab) and customer reviews. */

const MAX_ISSUES_SHOWN = 20;

type IconName = React.ComponentProps<typeof Feather>['name'];

/** A 422 from an import endpoint still carries the full check report. */
export function reportFromError<R>(err: unknown): R | null {
  const data = (err as { data?: unknown } | undefined)?.data as Record<string, unknown> | undefined;
  return data && typeof data === 'object' && 'summary' in data && 'issues' in data ? (data as R) : null;
}

/** A big, friendly tap target for picking the file; shows the chosen file and a spinner while it is checked. */
export function DropZone({
  file,
  checking,
  disabled,
  onPress,
  hint,
}: {
  file: PickedFile | null;
  checking: boolean;
  disabled: boolean;
  onPress: () => void;
  /** Under "Choose file"; defaults to the sales wording. */
  hint?: string;
}) {
  useTheme();
  const { t } = useI18n();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={file ? t('imp.chooseOther') : t('imp.choose')}
      style={{
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: file ? colors.border : colors.primary,
        backgroundColor: file ? colors.trackSoft : colors.primarySoft,
        borderRadius: radius.lg,
        padding: space.lg,
        alignItems: 'center',
        gap: space.sm,
        opacity: disabled && !checking ? 0.6 : 1,
      }}
    >
      {checking ? (
        <>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.body, { fontWeight: '600' }]}>{t('imp.checking')}</Text>
        </>
      ) : file ? (
        <>
          <IconBubble icon="file-text" tone="success" size={48} pop />
          <Text style={[styles.body, { fontWeight: '700', textAlign: 'center' }]} numberOfLines={2}>
            {file.name}
          </Text>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.primary }}>{t('imp.chooseOther')}</Text>
        </>
      ) : (
        <>
          <IconBubble icon="upload-cloud" size={56} pop />
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.primary }}>{t('imp.choose')}</Text>
          <Text style={styles.muted}>{hint ?? t('imp.dropHint')}</Text>
        </>
      )}
    </PressableScale>
  );
}

export function StatTile({ icon, label, value, index }: { icon: IconName; label: string; value: string; index: number }) {
  useTheme();
  return (
    <FadeIn
      delay={80 + index * 80}
      style={{
        flexGrow: 1,
        flexBasis: '45%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        backgroundColor: colors.trackSoft,
        borderRadius: radius.md,
        padding: space.sm,
      }}
    >
      <IconBubble icon={icon} tone="muted" size={30} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.muted, { fontSize: 12 }]}>{label}</Text>
        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }} numberOfLines={1}>
          {value}
        </Text>
      </View>
    </FadeIn>
  );
}

export function IssueList({
  issues,
  errorCount,
  warningCount,
}: {
  issues: ImportIssue[];
  errorCount: number;
  warningCount: number;
}) {
  useTheme();
  const { t } = useI18n();
  const shown = issues.slice(0, MAX_ISSUES_SHOWN);
  const total = errorCount + warningCount;
  return (
    <View style={{ gap: space.sm }}>
      <Text style={[styles.body, { fontWeight: '700' }]}>{t('imp.problems')}</Text>
      {shown.map((i, idx) => {
        const isError = i.severity === 'error';
        return (
          <View
            key={idx}
            style={{
              flexDirection: 'row',
              gap: space.sm,
              alignItems: 'flex-start',
              backgroundColor: isError ? colors.dangerSoft : colors.warningSoft,
              borderRadius: radius.sm,
              padding: space.sm,
            }}
          >
            <Feather name={isError ? 'x-circle' : 'alert-triangle'} size={15} color={isError ? colors.danger : colors.warning} style={{ marginTop: 2 }} />
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors.text }}>
              {i.line ? t('imp.line', { n: i.line }) : ''}
              {issueMessage(i.message)}
              {i.value ? ` ("${i.value}")` : ''}
            </Text>
          </View>
        );
      })}
      {total > shown.length ? <Text style={styles.muted}>{t('imp.more', { n: formatNumber(total - shown.length) })}</Text> : null}
    </View>
  );
}
