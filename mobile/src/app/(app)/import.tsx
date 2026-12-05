import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useDatasetsQuery, useImportDatasetMutation, useLoadDemoMutation } from '@/api/api';
import type { ImportResponse, PickedFile } from '@/api/types';
import { TrainingStatus } from '@/components/TrainingStatus';
import { Banner, Button, Card, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { errorMessage, formatDate, formatNumber } from '@/lib/format';

const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain'];
const MAX_ISSUES_SHOWN = 20;

/** A 422 from /datasets/import still carries the full validation report. */
function reportFromError(err: unknown): ImportResponse | null {
  const data = (err as { data?: unknown } | undefined)?.data as Partial<ImportResponse> | undefined;
  return data && typeof data === 'object' && 'summary' in data && 'issues' in data ? (data as ImportResponse) : null;
}

export default function ImportScreen() {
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
    const res = await DocumentPicker.getDocumentAsync({ type: CSV_TYPES, copyToCacheDirectory: true, multiple: false, base64: false });
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    const picked: PickedFile = { uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file };
    setFile(picked);
    setReport(null);
    // Validate straight away so the owner sees problems before anything is stored.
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
      <Title subtitle="Upload your POS sales export as a CSV file.">Import sales data</Title>

      {current ? (
        <Card title="Current data">
          <Text style={styles.body}>
            {current.filename} · {formatNumber(current.rows)} rows
          </Text>
          <Text style={styles.muted}>
            {formatDate(current.date_min)} – {formatDate(current.date_max)}
          </Text>
          {current.is_synthetic ? (
            <Banner tone="warning">
              This is synthetic demo data from a simulated cafe. Its figures do not describe a real business.
            </Banner>
          ) : null}
          <TrainingStatus />
        </Card>
      ) : null}

      {done ? (
        <Card>
          <Banner tone="success">
            Imported {formatNumber(done.dataset?.rows)} rows ({formatDate(done.dataset?.date_min)} –{' '}
            {formatDate(done.dataset?.date_max)}).
          </Banner>
          <Button label="View dashboard" onPress={() => router.navigate('/')} />
        </Card>
      ) : null}

      <Card title="Upload a CSV">
        <Button
          label={file ? 'Choose a different file' : 'Choose CSV file'}
          variant={file ? 'secondary' : 'primary'}
          onPress={pickFile}
          disabled={busy}
          loading={importState.isLoading && !report}
        />
        {file ? <Text style={styles.muted}>Selected: {file.name}</Text> : null}
        {error ? <Banner tone="error">{error}</Banner> : null}

        {s ? (
          <View style={{ gap: space.md }}>
            {s.fatal ? (
              <Banner tone="error">This file can’t be imported. Fix the problem below and choose it again.</Banner>
            ) : s.rejected_rows > 0 ? (
              <Banner tone="warning">
                {formatNumber(s.rejected_rows)} of {formatNumber(s.total_rows)} rows have errors and will be skipped.
              </Banner>
            ) : (
              <Banner tone="success">All {formatNumber(s.total_rows)} rows passed validation.</Banner>
            )}

            {!s.fatal ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
                <Stat label="Valid rows" value={formatNumber(s.valid_rows)} />
                <Stat label="Products" value={formatNumber(s.products)} />
                <Stat label="From" value={formatDate(s.date_min)} />
                <Stat label="To" value={formatDate(s.date_max)} />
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
                        { label: 'Replace existing', value: 'replace' },
                        { label: 'Add new dates', value: 'append' },
                      ]}
                    />
                    <Text style={styles.muted}>
                      {mode === 'replace'
                        ? 'Your current data will be deleted and replaced by this file.'
                        : 'Rows are added to your current data. Dates must not overlap.'}
                    </Text>
                  </View>
                ) : null}
                <Button
                  label={`Import ${formatNumber(s.valid_rows)} rows`}
                  onPress={confirmImport}
                  loading={importState.isLoading}
                  disabled={busy}
                />
              </>
            ) : null}
          </View>
        ) : null}
      </Card>

      <Card title="CSV format">
        <Text style={styles.body}>
          Required columns: <Text style={{ fontWeight: '600' }}>date, product_id, quantity, net_sales</Text>
        </Text>
        <Text style={styles.muted}>
          Optional: transaction_id, outlet_id, product_name, category, unit_price, discount, promotion_flag. Dates can
          be YYYY-MM-DD or DD/MM/YYYY. Forecasting needs at least 90 days of history.
        </Text>
      </Card>

      <Card title="No data yet?">
        <Text style={styles.muted}>
          Load almost 3 years of synthetic sales from a simulated Kuala Lumpur cafe to explore the app. This replaces
          any data you have imported.
        </Text>
        <Button label="Load demo data" variant="secondary" onPress={useDemo} loading={demoState.isLoading} disabled={busy} />
      </Card>
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ minWidth: 120 }}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={[styles.body, { fontWeight: '600' }]}>{value}</Text>
    </View>
  );
}

function IssueList({ report }: { report: ImportResponse }) {
  const shown = report.issues.slice(0, MAX_ISSUES_SHOWN);
  const total = report.summary.error_count + report.summary.warning_count;
  return (
    <View style={{ gap: space.xs }}>
      <Text style={[styles.body, { fontWeight: '600' }]}>Problems found</Text>
      {shown.map((i, idx) => (
        <Text key={idx} style={{ fontSize: 13, lineHeight: 19, color: i.severity === 'error' ? colors.danger : colors.warning }}>
          {i.line ? `Line ${i.line}: ` : ''}
          {i.message}
          {i.value ? ` ("${i.value}")` : ''}
        </Text>
      ))}
      {total > shown.length ? (
        <Text style={styles.muted}>…and {formatNumber(total - shown.length)} more.</Text>
      ) : null}
    </View>
  );
}
