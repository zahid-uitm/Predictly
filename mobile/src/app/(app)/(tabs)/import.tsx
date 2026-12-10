import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { type ColumnChoice, useDatasetsQuery, useImportDatasetMutation, useLoadDemoMutation } from '@/api/api';
import type { ImportResponse, PickedFile } from '@/api/types';
import { ColumnCheck, missingFields, sameChoice } from '@/components/ColumnCheck';
import { ChipChoice, IconBubble, SectionHeader, TipRow } from '@/components/friendly';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Screen, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber } from '@/lib/format';
import { FadeIn, PressableScale } from '@/lib/motion';
import { pickCsv } from '@/lib/pickCsv';
import { issueMessage, noteMessage } from '@/lib/serverText';
import { useTheme } from '@/theme';

const MAX_ISSUES_SHOWN = 20;

type IconName = React.ComponentProps<typeof Feather>['name'];

/** A 422 from /datasets/import still carries the full validation report. */
function reportFromError(err: unknown): ImportResponse | null {
  const data = (err as { data?: unknown } | undefined)?.data as Partial<ImportResponse> | undefined;
  return data && typeof data === 'object' && 'summary' in data && 'issues' in data ? (data as ImportResponse) : null;
}

export default function ImportScreen() {
  useTheme();
  const { t } = useI18n();
  const { data: datasets } = useDatasetsQuery();
  const [importDataset, importState] = useImportDatasetMutation();
  const [loadDemo, demoState] = useLoadDemoMutation();

  const [file, setFile] = useState<PickedFile | null>(null);
  const [report, setReportState] = useState<ImportResponse | null>(null);
  // The owner's choice of columns; starts as what the server matched.
  const [choice, setChoice] = useState<ColumnChoice>({});
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResponse | null>(null);

  function setReport(r: ImportResponse | null) {
    setReportState(r);
    setChoice({ ...(r?.columns?.fields ?? {}) });
  }

  /** Check the file (nothing is stored), with the owner's columns when they changed any. */
  async function check(picked: PickedFile, columns?: ColumnChoice) {
    try {
      setReport(await importDataset({ file: picked, preview: true, columns }).unwrap());
    } catch (err) {
      const r = reportFromError(err);
      if (r) setReport(r);
      else setError(errorMessage(err));
    }
  }

  const current = datasets?.[0];
  const busy = importState.isLoading || demoState.isLoading;

  async function pickFile() {
    setError(null);
    setDone(null);
    let picked: PickedFile | null;
    try {
      picked = await pickCsv();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('imp.pickerError'));
      return;
    }
    if (!picked) return;
    setFile(picked);
    setReport(null);
    // Check straight away so the owner sees problems before anything is stored.
    await check(picked);
  }

  async function recheck() {
    if (!file) return;
    setError(null);
    await check(file, choice);
  }

  async function confirmImport() {
    if (!file) return;
    setError(null);
    try {
      // Send the columns the owner saw, so the server remembers them for the next file from this POS.
      const res = await importDataset({ file, mode, columns: report?.columns?.fields }).unwrap();
      setDone(res);
      setFile(null);
      setReport(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function useDemo() {
    setError(null);
    try {
      setDone(await loadDemo().unwrap());
      setFile(null);
      setReport(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const s = report?.summary;
  const cols = report?.columns ?? null;
  const dirty = cols ? !sameChoice(choice, cols.fields) : false;
  const columnsMissing = cols ? missingFields(cols.fields).length > 0 : false;
  const unsure = cols?.source === 'detected' && Object.values(cols.confidence).includes('low');
  const canImport = Boolean(s && s.ok && s.valid_rows > 0 && !dirty);
  const checking = importState.isLoading && !report;
  // Where the owner is: 0 choose a file, 1 it is being checked or has problems, 2 ready to upload, 3 uploaded.
  const step = done ? 3 : canImport ? 2 : file ? 1 : 0;

  return (
    <Screen>
      <Title subtitle={t('imp.subtitle')}>{t('imp.title')}</Title>

      <Steps step={step} />

      {done ? (
        <Card>
          <FadeIn style={{ alignItems: 'center', gap: space.sm }}>
            <IconBubble icon="check" tone="success" size={64} pop />
            <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>{t('imp.doneTitle')}</Text>
            <Text style={[styles.body, { textAlign: 'center' }]}>
              {t('imp.done', {
                n: formatNumber(done.dataset?.rows),
                start: formatDate(done.dataset?.date_min),
                end: formatDate(done.dataset?.date_max),
              })}
            </Text>
          </FadeIn>
          <TrainingStatus compact />
          <Button label={t('imp.goHome')} onPress={() => router.navigate('/')} />
        </Card>
      ) : null}

      <Card title={t('imp.uploadTitle')}>
        <DropZone file={file} checking={checking} disabled={busy} onPress={pickFile} />
        {error ? <Banner tone="error">{error}</Banner> : null}

        {s ? (
          <View style={{ gap: space.md }}>
            {dirty ? (
              <Banner tone="info">{t('colm.editedBanner')}</Banner>
            ) : s.fatal && columnsMissing ? (
              <Banner tone="warning">{t('imp.fatalColumns')}</Banner>
            ) : s.fatal ? (
              <Banner tone="error">{t('imp.fatal')}</Banner>
            ) : s.rejected_rows > 0 ? (
              <Banner tone="warning">
                {t('imp.someBad', { bad: formatNumber(s.rejected_rows), total: formatNumber(s.total_rows) })}
              </Banner>
            ) : (
              <Banner tone="success">{t('imp.allGood', { n: formatNumber(s.total_rows) })}</Banner>
            )}

            {cols ? (
              <ColumnCheck
                info={cols}
                choice={choice}
                onChange={setChoice}
                dirty={dirty}
                onRecheck={recheck}
                checking={importState.isLoading}
              />
            ) : null}

            {canImport && unsure ? <Banner tone="warning">{t('colm.checkLow')}</Banner> : null}

            {report.notes && report.notes.length > 0 && !dirty ? (
              <View style={{ gap: space.xs }}>
                {report.notes.map((n) => (
                  <View key={n} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
                    <Feather name="info" size={15} color={colors.primary} style={{ marginTop: 2 }} />
                    <Text style={[styles.muted, { flex: 1 }]}>{noteMessage(n)}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {!s.fatal && !dirty ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                <StatTile index={0} icon="list" label={t('imp.statRecords')} value={formatNumber(s.valid_rows)} />
                <StatTile index={1} icon="package" label={t('imp.statProducts')} value={formatNumber(s.products)} />
                <StatTile index={2} icon="log-in" label={t('imp.statFrom')} value={formatDate(s.date_min)} />
                <StatTile index={3} icon="log-out" label={t('imp.statTo')} value={formatDate(s.date_max)} />
              </View>
            ) : null}

            {report.issues.length > 0 && !dirty && !(s.fatal && columnsMissing) ? <IssueList report={report} /> : null}

            {canImport ? (
              <>
                {current ? (
                  <View style={{ gap: space.sm }}>
                    <Text style={[styles.body, { fontWeight: '700' }]}>{t('imp.chooseMode')}</Text>
                    <ChipChoice
                      value={mode}
                      onChange={setMode}
                      options={[
                        { label: t('imp.replace'), value: 'replace', icon: 'refresh-cw' },
                        { label: t('imp.add'), value: 'append', icon: 'plus-circle' },
                      ]}
                    />
                    <Text style={styles.muted}>{mode === 'replace' ? t('imp.replaceNote') : t('imp.addNote')}</Text>
                  </View>
                ) : null}
                <Button
                  label={t('imp.confirm', { n: formatNumber(s.valid_rows) })}
                  onPress={confirmImport}
                  loading={importState.isLoading}
                  disabled={busy}
                />
              </>
            ) : null}
          </View>
        ) : null}
      </Card>

      {current ? (
        <Card title={t('imp.current')}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <IconBubble icon="database" size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.body, { fontWeight: '700' }]} numberOfLines={1}>
                {current.filename}
              </Text>
              <Text style={styles.muted}>{t('imp.records', { n: formatNumber(current.rows) })}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Feather name="calendar" size={15} color={colors.muted} />
            <Text style={styles.muted}>
              {formatDate(current.date_min)} – {formatDate(current.date_max)}
            </Text>
          </View>
          {current.is_synthetic ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}
          {!done ? <TrainingStatus /> : null}
        </Card>
      ) : null}

      <SectionHeader icon="help-circle" tone="accent" title={t('imp.helpTitle')} subtitle={t('imp.helpSub')} />

      <Card title={t('imp.howTitle')}>
        <TipRow index={0} icon="monitor" tone="primary" title={t('imp.how1Title')}>
          {t('imp.how1')}
        </TipRow>
        <TipRow index={1} icon="download" tone="primary" title={t('imp.how2Title')}>
          {t('imp.how2')}
        </TipRow>
        <TipRow index={2} icon="smartphone" tone="primary" title={t('imp.how3Title')}>
          {t('imp.how3')}
        </TipRow>
      </Card>

      <Card title={t('imp.needsTitle')}>
        <ColumnGuide />
        <Text style={styles.muted}>{t('imp.needsNote')}</Text>
        <Text style={[styles.label, { marginTop: space.xs }]}>{t('imp.example')}</Text>
        <Example />
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <IconBubble icon="coffee" tone="accent" size={40} />
          <Text style={{ flex: 1, fontSize: 17, fontWeight: '800', color: colors.text }}>{t('imp.demoTitle')}</Text>
        </View>
        <Text style={styles.muted}>{t('imp.demoBody')}</Text>
        <Button label={t('imp.demoCta')} variant="secondary" onPress={useDemo} loading={demoState.isLoading} disabled={busy} />
      </Card>
    </Screen>
  );
}

/** Choose → Check → Upload, with the steps already done ticked off. */
function Steps({ step }: { step: number }) {
  useTheme();
  const { t } = useI18n();
  const items: { icon: IconName; label: string }[] = [
    { icon: 'file-plus', label: t('imp.stepChoose') },
    { icon: 'search', label: t('imp.stepCheck') },
    { icon: 'upload-cloud', label: t('imp.stepSave') },
  ];
  return (
    <FadeIn style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      {items.map((it, i) => {
        const isDone = i < step;
        const isNow = i === step;
        const fg = isDone ? colors.onPrimary : isNow ? colors.primary : colors.muted;
        const bg = isDone ? colors.success : isNow ? colors.primarySoft : colors.trackSoft;
        return (
          <View key={it.label} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' }}>
              <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: i === 0 ? 'transparent' : i <= step ? colors.success : colors.border }} />
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: bg,
                  borderWidth: isNow ? 2 : 0,
                  borderColor: colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Feather name={isDone ? 'check' : it.icon} size={18} color={fg} />
              </View>
              <View
                style={{
                  flex: 1,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: i === items.length - 1 ? 'transparent' : i < step ? colors.success : colors.border,
                }}
              />
            </View>
            <Text style={{ fontSize: 13, fontWeight: isNow ? '700' : '500', color: isNow ? colors.text : colors.muted }}>{it.label}</Text>
          </View>
        );
      })}
    </FadeIn>
  );
}

/** A big, friendly tap target for picking the file; shows the chosen file and a spinner while it is checked. */
function DropZone({ file, checking, disabled, onPress }: { file: PickedFile | null; checking: boolean; disabled: boolean; onPress: () => void }) {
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
          <Text style={styles.muted}>{t('imp.dropHint')}</Text>
        </>
      )}
    </PressableScale>
  );
}

function StatTile({ icon, label, value, index }: { icon: IconName; label: string; value: string; index: number }) {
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

function ColumnGuide() {
  useTheme();
  const { t } = useI18n();
  const cols: { name: string; about: string; icon: IconName }[] = [
    { name: 'date', about: t('imp.colDate'), icon: 'calendar' },
    { name: 'product_id', about: t('imp.colItem'), icon: 'tag' },
    { name: 'quantity', about: t('imp.colQty'), icon: 'hash' },
    { name: 'net_sales', about: t('imp.colSales'), icon: 'dollar-sign' },
  ];
  return (
    <View style={{ gap: space.sm }}>
      {cols.map((c) => (
        <View key={c.name} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <IconBubble icon={c.icon} size={30} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.body, { fontWeight: '600' }]}>{c.about}</Text>
            <Text style={{ fontFamily: 'monospace', fontSize: 12, color: colors.muted }}>{c.name}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const EXAMPLE = [
  ['date', 'product_id', 'quantity', 'net_sales'],
  ['2025-06-30', 'KOPI-O', '42', '105.00'],
  ['2025-06-30', 'NASI-LMK', '35', '227.50'],
  ['2025-07-01', 'KOPI-O', '38', '95.00'],
];

function Example() {
  useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, minWidth: '100%' }}>
        {EXAMPLE.map((row, i) => (
          <View
            key={i}
            style={{
              flexDirection: 'row',
              backgroundColor: i === 0 ? colors.primarySoft : colors.card,
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: colors.border,
            }}
          >
            {row.map((cell, j) => (
              <Text
                key={j}
                style={{
                  flex: 1,
                  minWidth: j === 0 ? 84 : j === 1 ? 82 : 66,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  fontSize: 12,
                  fontWeight: i === 0 ? '600' : '400',
                  color: colors.text,
                }}
              >
                {cell}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function IssueList({ report }: { report: ImportResponse }) {
  useTheme();
  const { t } = useI18n();
  const shown = report.issues.slice(0, MAX_ISSUES_SHOWN);
  const total = report.summary.error_count + report.summary.warning_count;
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
