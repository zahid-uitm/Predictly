import Feather from '@expo/vector-icons/Feather';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, Text, View } from 'react-native';

import {
  useAnalyseReviewsMutation,
  useDeleteReviewMutation,
  useClearReviewsMutation,
  useImportReviewsMutation,
  useReviewSummaryQuery,
  useReviewsQuery,
} from '@/api/api';
import type { Aspect, AspectSummary, PickedFile, Review, ReviewImportResponse, ReviewSummary, Sentiment } from '@/api/types';
import { type Choice, ColumnCheck, REVIEW_COLUMNS, sameChoice } from '@/components/ColumnCheck';
import { ChipChoice, GrowBar, IconBubble, Pill, TipRow, type Tone } from '@/components/friendly';
import { Banner, Button, Card, Screen, styles } from '@/components/ui';
import { FeedbackQr } from '@/components/FeedbackQr';
import { ReviewsSales } from '@/components/ReviewsSales';
import { DropZone, IssueList, StatTile, reportFromError } from '@/components/upload';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber } from '@/lib/format';
import { FadeIn, PressableScale } from '@/lib/motion';
import { pickCsv } from '@/lib/pickCsv';
import { noteMessage } from '@/lib/serverText';
import { useTheme } from '@/theme';

const PAGE = 20;
type Mood = Sentiment | 'all';
const MOOD: Record<Sentiment, { icon: 'smile' | 'meh' | 'frown'; tone: Tone }> = {
  positive: { icon: 'smile', tone: 'success' },
  neutral: { icon: 'meh', tone: 'muted' },
  negative: { icon: 'frown', tone: 'warning' },   // amber, not red, as elsewhere in the app
};
const ASPECT_ICON: Record<Aspect, React.ComponentProps<typeof Feather>['name']> = {
  food: 'award',
  drinks: 'coffee',
  service: 'users',
  waiting: 'clock',
  price: 'tag',
  portion: 'pie-chart',
  cleanliness: 'droplet',
  place: 'home',
};

/** Customer reviews: upload them from any platform or feedback form, see how customers rate the business. */
export default function ReviewsScreen() {
  useTheme();
  const { t } = useI18n();
  const [reading, setReading] = useState(false);
  // While reviews are being read, ask again every few seconds until they are done.
  const summary = useReviewSummaryQuery(undefined, { pollingInterval: reading ? 3000 : 0 });
  const feel = summary.data?.sentiment;
  const busy = Boolean(feel && (feel.running || (feel.pending > 0 && !feel.error)));
  const [limit, setLimit] = useState(PAGE);
  const [mood, setMood] = useState<Mood>('all');
  const [aspect, setAspect] = useState<Aspect | null>(null);
  const list = useReviewsQuery({ limit, sentiment: mood === 'all' ? undefined : mood, aspect: aspect ?? undefined });
  if (busy !== reading) setReading(busy);
  const { refetch } = list;
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) void refetch();     // reading finished: show each review's mood
    wasBusy.current = busy;
  }, [busy, refetch]);
  const total = summary.data?.total ?? 0;

  return (
    <Screen
      edges={['bottom']}
      refreshControl={
        <RefreshControl
          refreshing={summary.isFetching && !summary.isLoading}
          onRefresh={() => {
            void summary.refetch();
            void list.refetch();
          }}
          tintColor={colors.primary}
        />
      }
    >
      {summary.error ? <Banner tone="error">{errorMessage(summary.error)}</Banner> : null}
      {summary.data && total > 0 ? <Overview s={summary.data} /> : null}
      {summary.data && total > 0 ? <Feelings s={summary.data} /> : null}
      {summary.data && summary.data.aspects.length > 0 ? (
        <Aspects
          items={summary.data.aspects}
          selected={aspect}
          onSelect={(a) => {
            setAspect(a === aspect ? null : a);
            setLimit(PAGE);
          }}
        />
      ) : null}

      {total > 0 ? <ReviewsSales /> : null}

      {total > 0 && list.data ? (
        <Card title={aspect ? t('asp.about', { aspect: t(`asp.${aspect}`) }) : t('rev.latest')}>
          {aspect ? (
            <Button label={t('asp.showAll')} variant="secondary" onPress={() => setAspect(null)} />
          ) : null}
          <ChipChoice<Mood>
            value={mood}
            onChange={(m) => {
              setMood(m);
              setLimit(PAGE);
            }}
            options={[
              { value: 'all', label: t('feel.all'), icon: 'list' },
              { value: 'positive', label: t('feel.positive'), icon: 'smile' },
              { value: 'neutral', label: t('feel.neutral'), icon: 'meh' },
              { value: 'negative', label: t('feel.negative'), icon: 'frown' },
            ]}
          />
          {list.data.items.length === 0 ? <Text style={styles.muted}>{t('feel.noneOfThese')}</Text> : null}
          {list.data.items.map((r, i) => (
            <ReviewRow key={r.id} r={r} first={i === 0} />
          ))}
          {list.data.total > list.data.items.length ? (
            <Button
              label={t('rev.showMore', { n: formatNumber(list.data.total - list.data.items.length) })}
              variant="secondary"
              onPress={() => setLimit(limit + PAGE)}
              loading={list.isFetching}
            />
          ) : null}
        </Card>
      ) : null}

      <AddReviews hasReviews={total > 0} />
      <FeedbackQr />

      <Card title={t('rev.whereTitle')}>
        <TipRow index={0} icon="map-pin" tone="primary" title={t('rev.where1Title')}>
          {t('rev.where1')}
        </TipRow>
        <TipRow index={1} icon="clipboard" tone="primary" title={t('rev.where2Title')}>
          {t('rev.where2')}
        </TipRow>
        <TipRow index={2} icon="shopping-bag" tone="primary" title={t('rev.where3Title')}>
          {t('rev.where3')}
        </TipRow>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <Feather name="shield" size={15} color={colors.success} style={{ marginTop: 2 }} />
          <Text style={[styles.muted, { flex: 1 }]}>{t('rev.privacy')}</Text>
        </View>
      </Card>

      {total > 0 ? <ClearAll total={total} /> : null}
    </Screen>
  );
}

/** Average stars, how many reviews, how the stars spread, and where they came from. */
function Overview({ s }: { s: ReviewSummary }) {
  useTheme();
  const { t } = useI18n();
  const most = Math.max(1, ...Object.values(s.stars));
  return (
    <Card>
      <FadeIn style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ alignItems: 'center', minWidth: 96 }}>
          <Text style={{ fontSize: 40, fontWeight: '800', color: colors.text }}>
            {s.avg_rating != null ? s.avg_rating.toFixed(1) : '–'}
          </Text>
          <Stars rating={s.avg_rating} size={16} />
          <Text style={[styles.muted, { marginTop: 4 }]}>{t('rev.count', { n: formatNumber(s.total) })}</Text>
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          {[5, 4, 3, 2, 1].map((n, i) => (
            <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Text style={{ width: 14, fontSize: 13, color: colors.muted, textAlign: 'right' }}>{n}</Text>
              <View style={{ flex: 1 }}>
                <GrowBar pct={((s.stars[String(n)] ?? 0) / most) * 100} color={colors.accent} delay={i * 60} height={8} />
              </View>
              <Text style={{ width: 32, fontSize: 13, color: colors.muted }}>{formatNumber(s.stars[String(n)] ?? 0)}</Text>
            </View>
          ))}
        </View>
      </FadeIn>
      <Text style={styles.muted}>
        {t('rev.range', { start: formatDate(s.date_min), end: formatDate(s.date_max), text: formatNumber(s.with_text) })}
      </Text>
      {s.by_source.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {s.by_source.map((x) => (
            <Pill key={x.source} icon="globe" tone="primary" text={`${sourceName(x.source, t)} · ${formatNumber(x.count)}`} />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/** How customers feel: the share of positive, neutral and negative reviews, and whether they are still being read. */
function Feelings({ s }: { s: ReviewSummary }) {
  useTheme();
  const { t } = useI18n();
  const [retry, retrying] = useAnalyseReviewsMutation();
  const f = s.sentiment;
  const read = f.positive + f.neutral + f.negative;
  const pct = (n: number) => (read ? Math.round((n / read) * 100) : 0);
  const parts: { key: Sentiment; n: number; color: string }[] = [
    { key: 'positive', n: f.positive, color: colors.success },
    { key: 'neutral', n: f.neutral, color: colors.barMuted },
    { key: 'negative', n: f.negative, color: colors.warning },
  ];
  return (
    <Card title={t('feel.title')}>
      {read > 0 ? (
        <FadeIn style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.track }}>
            {parts.map((p) => (p.n > 0 ? <View key={p.key} style={{ flex: p.n, backgroundColor: p.color }} /> : null))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {parts.map((p) => (
              <Pill
                key={p.key}
                icon={MOOD[p.key].icon}
                tone={MOOD[p.key].tone}
                text={`${t(`feel.${p.key}`)} ${pct(p.n)}% · ${formatNumber(p.n)}`}
              />
            ))}
          </View>
          <Text style={styles.body}>{t(f.negative > f.positive ? 'feel.mostlyBad' : pct(f.positive) >= 60 ? 'feel.mostlyGood' : 'feel.mixed')}</Text>
        </FadeIn>
      ) : null}

      {f.running || (f.pending > 0 && !f.error) ? (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.muted, { flex: 1 }]}>{t('feel.reading', { n: formatNumber(f.pending) })}</Text>
        </View>
      ) : f.error ? (
        <View style={{ gap: space.sm }}>
          <Banner tone="warning">{f.stars_only > 0 ? t('feel.starsOnly') : t('feel.failed')}</Banner>
          <Button label={t('feel.retry')} variant="secondary" onPress={() => void retry()} loading={retrying.isLoading} />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
        <Feather name="info" size={15} color={colors.muted} style={{ marginTop: 2 }} />
        <Text style={[styles.muted, { flex: 1 }]}>{t('feel.how')}</Text>
      </View>
    </Card>
  );
}

/** What customers talk about: each aspect, how often it comes up, and how customers feel about it. */
function Aspects({ items, selected, onSelect }: { items: AspectSummary[]; selected: Aspect | null; onSelect: (a: Aspect) => void }) {
  useTheme();
  const { t } = useI18n();
  const name = (a: Aspect) => t(`asp.${a}`);
  const enough = items.filter((a) => a.mentions >= 2 && a.avg_polarity != null);
  const best = [...enough].sort((a, b) => (b.avg_polarity ?? 0) - (a.avg_polarity ?? 0))[0];
  const worst = [...enough].filter((a) => a.negative > 0).sort((a, b) => b.negative - a.negative || (a.avg_polarity ?? 0) - (b.avg_polarity ?? 0))[0];
  return (
    <Card title={t('asp.title')}>
      {best && (best.avg_polarity ?? 0) >= 0.2 ? (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <Feather name="thumbs-up" size={16} color={colors.success} style={{ marginTop: 2 }} />
          <Text style={[styles.body, { flex: 1 }]}>{t('asp.best', { aspect: name(best.aspect).toLowerCase() })}</Text>
        </View>
      ) : null}
      {worst && worst.aspect !== best?.aspect ? (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <Feather name="alert-circle" size={16} color={colors.warning} style={{ marginTop: 2 }} />
          <Text style={[styles.body, { flex: 1 }]}>{t('asp.worst', { aspect: name(worst.aspect), n: formatNumber(worst.negative) })}</Text>
        </View>
      ) : null}
      {items.map((a, i) => {
        const on = selected === a.aspect;
        const quote = a.example_bad ?? a.example_good;
        return (
          <PressableScale
            key={a.aspect}
            onPress={() => onSelect(a.aspect)}
            accessibilityLabel={t('asp.tapHint', { aspect: name(a.aspect) })}
            style={{
              gap: 6,
              padding: space.sm,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: on ? colors.primary : colors.border,
              backgroundColor: on ? colors.primarySoft : 'transparent',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <IconBubble icon={ASPECT_ICON[a.aspect]} tone={on ? 'primary' : 'muted'} size={30} />
              <Text style={[styles.body, { fontWeight: '700', flex: 1 }]}>{name(a.aspect)}</Text>
              <Text style={styles.muted}>{a.mentions === 1 ? t('asp.mention1') : t('asp.mentions', { n: formatNumber(a.mentions) })}</Text>
              <Feather name={on ? 'x' : 'chevron-right'} size={16} color={colors.muted} />
            </View>
            <MoodBar positive={a.positive} neutral={a.neutral} negative={a.negative} delay={i * 60} />
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <Text style={{ fontSize: 12, color: colors.success }}>{t('asp.good', { n: formatNumber(a.positive) })}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('asp.okay', { n: formatNumber(a.neutral) })}</Text>
              <Text style={{ fontSize: 12, color: colors.warning }}>{t('asp.bad', { n: formatNumber(a.negative) })}</Text>
            </View>
            {quote ? (
              <Text style={[styles.muted, { fontStyle: 'italic' }]} numberOfLines={2}>
                “{quote}”
              </Text>
            ) : null}
          </PressableScale>
        );
      })}
      <Text style={styles.muted}>{t('asp.note')}</Text>
    </Card>
  );
}

/** A bar split into happy, okay and unhappy. */
function MoodBar({ positive, neutral, negative, delay = 0 }: { positive: number; neutral: number; negative: number; delay?: number }) {
  useTheme();
  const total = positive + neutral + negative;
  if (!total) return null;
  return (
    <FadeIn delay={delay} style={{ flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.track }}>
      {positive ? <View style={{ flex: positive, backgroundColor: colors.success }} /> : null}
      {neutral ? <View style={{ flex: neutral, backgroundColor: colors.barMuted }} /> : null}
      {negative ? <View style={{ flex: negative, backgroundColor: colors.warning }} /> : null}
    </FadeIn>
  );
}

/** Choose a file → check it (columns, problems) → add the reviews. */
function AddReviews({ hasReviews }: { hasReviews: boolean }) {
  useTheme();
  const { t } = useI18n();
  const [importReviews, state] = useImportReviewsMutation();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [report, setReportState] = useState<ReviewImportResponse | null>(null);
  const [choice, setChoice] = useState<Choice>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReviewImportResponse | null>(null);

  function setReport(r: ReviewImportResponse | null) {
    setReportState(r);
    setChoice({ ...(r?.columns?.fields ?? {}) });
  }

  async function check(picked: PickedFile, columns?: Choice) {
    try {
      setReport(await importReviews({ file: picked, preview: true, columns }).unwrap());
    } catch (err) {
      const r = reportFromError<ReviewImportResponse>(err);
      if (r) setReport(r);
      else setError(errorMessage(err));
    }
  }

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
    await check(picked);
  }

  async function add() {
    if (!file) return;
    setError(null);
    try {
      setDone(await importReviews({ file, columns: report?.columns?.fields }).unwrap());
      setFile(null);
      setReport(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const s = report?.summary;
  const cols = report?.columns ?? null;
  const dirty = cols ? !sameChoice(choice, cols.fields) : false;
  const columnsMissing = cols ? REVIEW_COLUMNS.missing(cols.fields).length > 0 : false;
  const unsure = cols?.source === 'detected' && Object.values(cols.confidence).includes('low');
  const canAdd = Boolean(s && s.ok && s.valid_rows > 0 && !dirty);
  const checking = state.isLoading && !report;

  return (
    <Card title={hasReviews ? t('rev.addMore') : t('rev.addTitle')}>
      {!hasReviews && !file && !done ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <IconBubble icon="message-circle" tone="accent" size={44} />
          <Text style={[styles.body, { flex: 1 }]}>{t('rev.intro')}</Text>
        </View>
      ) : null}

      {done ? (
        <Banner tone="success">
          {done.already_had > 0
            ? t('rev.addedSome', { n: formatNumber(done.added), had: formatNumber(done.already_had) })
            : t('rev.added', { n: formatNumber(done.added) })}
        </Banner>
      ) : null}

      <DropZone file={file} checking={checking} disabled={state.isLoading} onPress={pickFile} hint={t('rev.dropHint')} />
      {error ? <Banner tone="error">{error}</Banner> : null}

      {s && report ? (
        <View style={{ gap: space.md }}>
          {dirty ? (
            <Banner tone="info">{t('colm.editedBanner')}</Banner>
          ) : s.fatal && columnsMissing ? (
            <Banner tone="warning">{t('imp.fatalColumns')}</Banner>
          ) : s.fatal ? (
            <Banner tone="error">{t('imp.fatal')}</Banner>
          ) : s.rejected_rows > 0 ? (
            <Banner tone="warning">{t('imp.someBad', { bad: formatNumber(s.rejected_rows), total: formatNumber(s.total_rows) })}</Banner>
          ) : (
            <Banner tone="success">{t('imp.allGood', { n: formatNumber(s.total_rows) })}</Banner>
          )}

          {cols ? (
            <ColumnCheck
              spec={REVIEW_COLUMNS}
              info={cols}
              choice={choice}
              onChange={setChoice}
              dirty={dirty}
              onRecheck={() => file && void check(file, choice)}
              checking={state.isLoading}
            />
          ) : null}

          {canAdd && unsure ? <Banner tone="warning">{t('colm.checkLow')}</Banner> : null}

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
              <StatTile index={0} icon="message-square" label={t('rev.statReviews')} value={formatNumber(s.valid_rows)} />
              <StatTile index={1} icon="star" label={t('rev.statAvg')} value={s.avg_rating != null ? `${s.avg_rating.toFixed(1)} ★` : '–'} />
              <StatTile index={2} icon="log-in" label={t('imp.statFrom')} value={formatDate(s.date_min)} />
              <StatTile index={3} icon="log-out" label={t('imp.statTo')} value={formatDate(s.date_max)} />
            </View>
          ) : null}

          {report.issues.length > 0 && !dirty && !(s.fatal && columnsMissing) ? (
            <IssueList issues={report.issues} errorCount={s.error_count} warningCount={s.warning_count} />
          ) : null}

          {canAdd ? (
            <>
              <Text style={styles.muted}>{t('rev.addNote')}</Text>
              <Button label={t('rev.addCta', { n: formatNumber(s.valid_rows) })} onPress={add} loading={state.isLoading} disabled={state.isLoading} />
            </>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function ReviewRow({ r, first }: { r: Review; first: boolean }) {
  useTheme();
  const { t } = useI18n();
  const [remove, removing] = useDeleteReviewMutation();
  const [asking, setAsking] = useState(false);
  return (
    <View style={{ gap: 4, paddingTop: first ? 0 : space.sm, borderTopWidth: first ? 0 : 1, borderTopColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        {r.rating != null ? <Stars rating={r.rating} size={14} /> : null}
        <Text style={styles.muted}>{formatDate(r.review_date)}</Text>
        <Pill text={sourceName(r.source, t)} />
        {r.sentiment ? <Pill icon={MOOD[r.sentiment].icon} tone={MOOD[r.sentiment].tone} text={t(`feel.${r.sentiment}`)} /> : null}
      </View>
      {r.aspects && r.aspects.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {r.aspects.map((a) => (
            <Pill key={a.aspect} icon={MOOD[a.label].icon} tone={MOOD[a.label].tone} text={t(`asp.${a.aspect}`)} />
          ))}
        </View>
      ) : null}
      {r.text ? (
        <Text style={[styles.body, { lineHeight: 21 }]} numberOfLines={5}>
          {r.text}
        </Text>
      ) : (
        <Text style={[styles.muted, { fontStyle: 'italic' }]}>{t('rev.noText')}</Text>
      )}
      {/* Remove one review (e.g. an unwanted answer to the feedback form): a second tap confirms. */}
      <PressableScale
        onPress={() => (asking ? void remove(r.id) : setAsking(true))}
        disabled={removing.isLoading}
        accessibilityLabel={asking ? t('rev.removeOneAsk') : t('rev.removeOne')}
        style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 }}
      >
        <Feather name="trash-2" size={13} color={asking ? colors.danger : colors.muted} />
        <Text style={{ fontSize: 12, color: asking ? colors.danger : colors.muted, fontWeight: asking ? '700' : '400' }}>
          {asking ? t('rev.removeOneAsk') : t('rev.removeOne')}
        </Text>
      </PressableScale>
    </View>
  );
}

/** Five stars, filled to the nearest whole star. */
function Stars({ rating, size }: { rating: number | null; size: number }) {
  useTheme();
  const r = rating == null ? 0 : Math.round(rating);
  return (
    <View style={{ flexDirection: 'row', gap: 1 }} accessibilityLabel={rating == null ? undefined : `${rating} / 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Text key={i} style={{ fontSize: size, color: i <= r ? colors.accent : colors.border }}>
          ★
        </Text>
      ))}
    </View>
  );
}

function sourceName(source: string, t: ReturnType<typeof useI18n>['t']): string {
  if (source === 'upload') return t('rev.uploaded');
  if (source === 'feedback') return t('rev.fromForm');
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/** Remove every review, after a second tap that says it cannot be undone. */
function ClearAll({ total }: { total: number }) {
  useTheme();
  const { t } = useI18n();
  const [clear, state] = useClearReviewsMutation();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <Button label={t('rev.clear')} variant="secondary" onPress={() => setAsking(true)} />;
  }
  return (
    <View style={{ gap: space.sm, backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: space.md }}>
      <Text style={[styles.body, { fontWeight: '700' }]}>{t('rev.clearAsk', { n: formatNumber(total) })}</Text>
      <Text style={styles.muted}>{t('rev.clearNote')}</Text>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Button label={t('google.cancel')} variant="secondary" onPress={() => setAsking(false)} disabled={state.isLoading} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label={t('rev.clearYes')}
            onPress={async () => {
              await clear().unwrap().catch(() => undefined);
              setAsking(false);
            }}
            loading={state.isLoading}
          />
        </View>
      </View>
    </View>
  );
}
