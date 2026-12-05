import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { useDatasetsQuery, useImportDatasetMutation, useLoadDemoMutation } from '@/api/api';
import type { ImportResponse, PickedFile } from '@/api/types';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber } from '@/lib/format';
import { pickCsv } from '@/lib/pickCsv';
import { issueMessage } from '@/lib/serverText';
import { useTheme } from '@/theme';

const MAX_ISSUES_SHOWN = 20;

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
  const [report, setReport] = useState<ImportResponse | null>(null);
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResponse | null>(null);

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
    try {
      setReport(await importDataset({ file: picked, preview: true }).unwrap());
    } catch (err) {
      const r = reportFromError(err);
      if (r) setReport(r);
      else setError(errorMessage(err));
    }
  }

  async function confirmImport() {
    if (!file) return;
    setError(null);
    try {
      const res = await importDataset({ file, mode }).unwrap();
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
  const canImport = Boolean(s && s.ok && s.valid_rows > 0);

  return (
    <Screen>
      <Title subtitle={t('imp.subtitle')}>{t('imp.title')}</Title>

      {done ? (
        <Card>
          <Banner tone="success">
            {t('imp.done', {
              n: formatNumber(done.dataset?.rows),
              start: formatDate(done.dataset?.date_min),
              end: formatDate(done.dataset?.date_max),
            })}
          </Banner>
          <TrainingStatus compact />
          <Button label={t('imp.goHome')} onPress={() => router.navigate('/')} />
        </Card>
      ) : null}

      <Card title={t('imp.uploadTitle')}>
        <Button
          label={file ? t('imp.chooseOther') : t('imp.choose')}
          variant={file ? 'secondary' : 'primary'}
          onPress={pickFile}
          disabled={busy}
          loading={importState.isLoading && !report}
        />
        {file ? <Text style={styles.muted}>{t('imp.selected', { name: file.name })}</Text> : null}
        {error ? <Banner tone="error">{error}</Banner> : null}

        {s ? (
          <View style={{ gap: space.md }}>
            {s.fatal ? (
              <Banner tone="error">{t('imp.fatal')}</Banner>
            ) : s.rejected_rows > 0 ? (
              <Banner tone="warning">
                {t('imp.someBad', { bad: formatNumber(s.rejected_rows), total: formatNumber(s.total_rows) })}
              </Banner>
            ) : (
              <Banner tone="success">{t('imp.allGood', { n: formatNumber(s.total_rows) })}</Banner>
            )}

            {!s.fatal ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
                <Stat label={t('imp.statRecords')} value={formatNumber(s.valid_rows)} />
                <Stat label={t('imp.statProducts')} value={formatNumber(s.products)} />
                <Stat label={t('imp.statFrom')} value={formatDate(s.date_min)} />
                <Stat label={t('imp.statTo')} value={formatDate(s.date_max)} />
              </View>
            ) : null}

            {report.issues.length > 0 ? <IssueList report={report} /> : null}

            {canImport ? (
              <>
                {current ? (
                  <View style={{ gap: space.sm }}>
                    <Segmented
                      value={mode}
                      onChange={setMode}
                      options={[
                        { label: t('imp.replace'), value: 'replace' },
                        { label: t('imp.add'), value: 'append' },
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
          <Text style={styles.body}>
            {current.filename} ·{' '}
            {t('imp.records', { n: formatNumber(current.rows) })}
          </Text>
          <Text style={styles.muted}>
            {formatDate(current.date_min)} – {formatDate(current.date_max)}
          </Text>
          {current.is_synthetic ? <Banner tone="warning">{t('common.synthetic')}</Banner> : null}
          {!done ? <TrainingStatus /> : null}
        </Card>
      ) : null}

      <Card title={t('imp.howTitle')}>
        <Step n={1} text={t('imp.how1')} />
        <Step n={2} text={t('imp.how2')} />
        <Step n={3} text={t('imp.how3')} />
      </Card>

      <Card title={t('imp.needsTitle')}>
        <ColumnGuide />
        <Text style={styles.muted}>{t('imp.needsNote')}</Text>
        <Text style={[styles.label, { marginTop: space.xs }]}>{t('imp.example')}</Text>
        <Example />
      </Card>

      <Card title={t('imp.demoTitle')}>
        <Text style={styles.muted}>{t('imp.demoBody')}</Text>
        <Button label={t('imp.demoCta')} variant="secondary" onPress={useDemo} loading={demoState.isLoading} disabled={busy} />
      </Card>
    </Screen>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.md }}>
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          backgroundColor: colors.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: colors.primary, fontWeight: '700' }}>{n}</Text>
      </View>
      <Text style={[styles.body, { flex: 1 }]}>{text}</Text>
    </View>
  );
}

function ColumnGuide() {
  useTheme();
  const { t } = useI18n();
  const cols = [
    { name: 'date', about: t('imp.colDate') },
    { name: 'product_id', about: t('imp.colItem') },
    { name: 'quantity', about: t('imp.colQty') },
    { name: 'net_sales', about: t('imp.colSales') },
  ];
  return (
    <View style={{ gap: space.sm }}>
      {cols.map((c) => (
        <View key={c.name} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <Text
            style={{
              fontFamily: 'monospace',
              fontSize: 13,
              color: colors.primary,
              backgroundColor: colors.primarySoft,
              borderRadius: radius.sm,
              paddingHorizontal: 6,
              paddingVertical: 2,
              minWidth: 96,
            }}
          >
            {c.name}
          </Text>
          <Text style={[styles.body, { flex: 1 }]}>{c.about}</Text>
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

function Stat({ label, value }: { label: string; value: string }) {
  useTheme();
  return (
    <View style={{ minWidth: 120 }}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={[styles.body, { fontWeight: '600' }]}>{value}</Text>
    </View>
  );
}

function IssueList({ report }: { report: ImportResponse }) {
  useTheme();
  const { t } = useI18n();
  const shown = report.issues.slice(0, MAX_ISSUES_SHOWN);
  const total = report.summary.error_count + report.summary.warning_count;
  return (
    <View style={{ gap: space.xs }}>
      <Text style={[styles.body, { fontWeight: '600' }]}>{t('imp.problems')}</Text>
      {shown.map((i, idx) => (
        <Text key={idx} style={{ fontSize: 13, lineHeight: 19, color: i.severity === 'error' ? colors.danger : colors.warning }}>
          {i.line ? t('imp.line', { n: i.line }) : ''}
          {issueMessage(i.message)}
          {i.value ? ` ("${i.value}")` : ''}
        </Text>
      ))}
      {total > shown.length ? <Text style={styles.muted}>{t('imp.more', { n: formatNumber(total - shown.length) })}</Text> : null}
    </View>
  );
}
