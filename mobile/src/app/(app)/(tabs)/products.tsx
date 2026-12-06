import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, Text, TextInput, View } from 'react-native';

import { useProductForecastsQuery, useProductsQuery } from '@/api/api';
import type { ProductForecastItem, ProductItem, ProductSort } from '@/api/types';
import { ChangePill, ChipChoice, GrowBar, IconBubble, Medal, Pill, TipRow, type Tone } from '@/components/friendly';
import { HAS_FORECAST, formatUnits } from '@/components/ProductForecast';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';
import { FadeIn, PressableScale } from '@/lib/motion';
import { useTheme } from '@/theme';

export default function ProductsScreen() {
  useTheme();
  const { t } = useI18n();
  const PERIODS = [
    { label: t('common.days7'), value: 7 },
    { label: t('common.days30'), value: 30 },
    { label: t('common.days90'), value: 90 },
  ];
  const SORTS: { label: string; value: ProductSort; icon: React.ComponentProps<typeof Feather>['name'] }[] = [
    { label: t('prod.sortSales'), value: 'revenue', icon: 'dollar-sign' },
    { label: t('prod.sortQty'), value: 'quantity', icon: 'package' },
    { label: t('prod.sortGrowth'), value: 'growth', icon: 'trending-up' },
  ];
  const [view, setView] = useState<'past' | 'next'>('past');
  const [days, setDays] = useState(30);
  const [sort, setSort] = useState<ProductSort>('revenue');
  const [query, setQuery] = useState('');
  const products = useProductsQuery({ days, sort, limit: 500 });

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = products.data?.items ?? [];
    if (!q) return all;
    return all.filter((p) =>
      [p.product_name, p.product_id, p.category].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [products.data, query]);

  const noData = products.error && 'status' in products.error && products.error.status === 404;
  const refreshing = products.isFetching && !products.isLoading;

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void products.refetch()} tintColor={colors.primary} />}
    >
      <Title subtitle={t('prod.subtitle')}>{t('prod.title')}</Title>

      {!noData && !products.isLoading && !products.error ? (
        <Segmented
          options={[
            { label: t('prod.viewPast'), value: 'past' as const },
            { label: t('prod.viewNext'), value: 'next' as const },
          ]}
          value={view}
          onChange={setView}
        />
      ) : null}

      {view === 'next' && !noData ? (
        <NextWeek query={query} onQuery={setQuery} />
      ) : noData ? (
        <Card title={t('fc.noneTitle')}>
          <Text style={styles.body}>{t('srv.noData')}</Text>
          <Button label={t('home.uploadCta')} onPress={() => router.navigate('/import')} />
        </Card>
      ) : products.isLoading ? (
        <Loading label={t('prod.loading')} />
      ) : products.error ? (
        <Card>
          <Banner tone="error">{errorMessage(products.error)}</Banner>
          <Button label={t('common.tryAgain')} variant="secondary" onPress={() => void products.refetch()} />
        </Card>
      ) : products.data ? (
        <>
          <Segmented options={PERIODS} value={days} onChange={setDays} />
          {!query ? <Spotlight items={products.data.items} days={days} /> : null}
          <View style={{ gap: space.sm }}>
            <Text style={styles.label}>{t('prod.sortBy')}</Text>
            <ChipChoice options={SORTS} value={sort} onChange={setSort} />
          </View>
          <Search value={query} onChange={setQuery} />
          <Text style={[styles.muted, { marginTop: -space.sm }]}>
            {formatDate(products.data.period.start)} – {formatDate(products.data.period.end)} ·{' '}
            {query
              ? t('prod.countFiltered', { shown: items.length, n: products.data.total_products })
              : t('prod.count', { n: products.data.total_products })}
            {sort === 'growth' ? ` · ${t('prod.growthNote')}` : ''}
          </Text>

          <Card style={{ paddingVertical: space.xs }}>
            {items.length === 0 ? (
              <Text style={[styles.muted, { paddingVertical: space.md }]}>{t('prod.noMatch', { q: query })}</Text>
            ) : (
              items.map((p, i) => (
                <ProductRow
                  key={`${sort}-${days}-${p.product_id}`}
                  p={p}
                  days={days}
                  last={i === items.length - 1}
                  index={i}
                  maxShare={Math.max(...items.map((x) => x.share_pct), 1)}
                  medals={sort !== 'growth' && !query}
                />
              ))
            )}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const open = (id: string, days?: number) =>
  router.push({ pathname: '/product/[id]', params: days ? { id, days: String(days) } : { id } });

/**
 * The three things worth knowing first: what sells most, and which items are clearly selling more or less
 * than before (ignoring tiny items, whose percentages swing on a handful of sales).
 */
function Spotlight({ items, days }: { items: ProductItem[]; days: number }) {
  useTheme();
  const { t } = useI18n();
  if (items.length < 2) return null;
  const best = items.reduce((a, b) => (b.revenue > a.revenue ? b : a));
  const sizeable = items.filter((p) => p.share_pct >= 2 && p.growth_pct != null);
  const rising = sizeable.filter((p) => p.growth_pct! >= 5).sort((a, b) => b.growth_pct! - a.growth_pct!)[0];
  const falling = sizeable.filter((p) => p.growth_pct! <= -5).sort((a, b) => a.growth_pct! - b.growth_pct!)[0];
  const rows: { p: ProductItem; icon: React.ComponentProps<typeof Feather>['name']; tone: Tone; label: string; sub: string }[] = [
    {
      p: best,
      icon: 'award',
      tone: 'accent',
      label: t('prod.spotBest'),
      sub: t('prod.spotBestSub', { value: formatRM(best.revenue), share: `${best.share_pct.toFixed(0)}%` }),
    },
  ];
  if (rising) {
    rows.push({ p: rising, icon: 'trending-up', tone: 'success', label: t('prod.spotRising'),
      sub: t('prod.spotChangeSub', { sold: formatNumber(rising.quantity), pct: formatPct(rising.growth_pct) }) });
  }
  if (falling) {
    rows.push({ p: falling, icon: 'trending-down', tone: 'warning', label: t('prod.spotFalling'),
      sub: t('prod.spotChangeSub', { sold: formatNumber(falling.quantity), pct: formatPct(falling.growth_pct) }) });
  }
  return (
    <Card title={t('prod.spotlight')}>
      {rows.map((r, i) => (
        <FadeIn key={r.label} delay={100 + i * 110}>
          <PressableScale onPress={() => open(r.p.product_id, days)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <IconBubble icon={r.icon} tone={r.tone} size={40} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: r.tone === 'accent' ? colors.accent : r.tone === 'success' ? colors.success : colors.warning }}>
                {r.label}
              </Text>
              <Text style={[styles.body, { fontWeight: '600' }]} numberOfLines={1}>
                {r.p.product_name ?? r.p.product_id}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={1}>
                {r.sub}
              </Text>
            </View>
            <Feather name="chevron-right" size={16} color={colors.muted} />
          </PressableScale>
        </FadeIn>
      ))}
    </Card>
  );
}

function ProductRow({
  p,
  days,
  last,
  index,
  maxShare,
  medals,
}: {
  p: ProductItem;
  days: number;
  last: boolean;
  index: number;
  maxShare: number;
  medals: boolean;
}) {
  useTheme();
  const { t } = useI18n();
  return (
    <PressableScale
      accessibilityLabel={`${p.product_name ?? p.product_id}, ${formatRM(p.revenue)}, ${formatNumber(p.quantity)} units`}
      onPress={() => open(p.product_id, days)}
      style={{ paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, gap: 8 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Medal rank={medals ? p.rank : index + 1} size={28} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.body, { fontWeight: '600' }]} numberOfLines={1}>
            {p.product_name ?? p.product_id}
          </Text>
          <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={1}>
            {t('home.sold', { n: formatNumber(p.quantity) })}
            {p.category ? ` · ${p.category}` : ''}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text style={[styles.body, { fontWeight: '700' }]}>{formatRM(p.revenue)}</Text>
          {p.growth_pct != null ? <ChangePill change={p.growth_pct} /> : <Pill text={t('common.new')} tone="primary" icon="star" />}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <GrowBar pct={(p.share_pct / maxShare) * 100} delay={Math.min(index, 12) * 45} color={medals && p.rank === 1 ? colors.accent : colors.primary} />
        </View>
        <Text style={{ fontSize: 11, color: colors.muted, width: 40, textAlign: 'right' }}>{`${p.share_pct.toFixed(1)}%`}</Text>
      </View>
    </PressableScale>
  );
}

function Search({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  useTheme();
  const { t } = useI18n();
  return (
    <View style={[styles.input, { flexDirection: 'row', alignItems: 'center', gap: space.sm }]}>
      <Feather name="search" size={16} color={colors.muted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={t('prod.search')}
        placeholderTextColor={colors.muted}
        style={{ flex: 1, fontSize: 16, color: colors.text, minHeight: 44 }}
        accessibilityLabel={t('prod.searchA11y')}
        autoCorrect={false}
      />
    </View>
  );
}

function matches(p: { product_name: string | null; product_id: string; category: string | null }, q: string) {
  return [p.product_name, p.product_id, p.category].some((v) => v?.toLowerCase().includes(q));
}

/** Expected units per product over the next 7 days, compared with the last 7. */
function NextWeek({ query, onQuery }: { query: string; onQuery: (v: string) => void }) {
  useTheme();
  const { t } = useI18n();
  const fc = useProductForecastsQuery({ horizon: 7 });
  const q = query.trim().toLowerCase();
  const items = (fc.data?.items ?? []).filter((p) => !q || matches(p, q));

  if (fc.isLoading) return <Loading label={t('pf.loading')} />;
  if (fc.error || !fc.data) {
    return (
      <Card>
        <Banner tone="info">{errorMessage(fc.error)}</Banner>
        <Button label={t('common.tryAgain')} variant="secondary" onPress={() => void fc.refetch()} />
      </Card>
    );
  }
  const start = new Date(`${fc.data.data_end}T00:00:00`);
  const iso = (n: number) => {
    const d = new Date(start);
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const test = fc.data.test;
  const withFc = fc.data.items.filter((p) => HAS_FORECAST.has(p.status) && p.change_pct != null);
  const rising = withFc.filter((p) => p.change_pct! >= 5).length;
  const falling = withFc.filter((p) => p.change_pct! <= -5).length;
  const steady = withFc.length - rising - falling;
  return (
    <FadeIn style={{ gap: space.lg }}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <IconBubble icon="package" size={30} />
          <Text style={[styles.cardTitle, { flex: 1 }]}>{t('prod.fcHeader', { start: formatDate(iso(1), false), end: formatDate(iso(7), false) })}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <CountTile n={rising} label={t('prod.fcRising')} icon="trending-up" tone="success" index={0} />
          <CountTile n={steady} label={t('prod.fcSteady')} icon="minus" tone="primary" index={1} />
          <CountTile n={falling} label={t('prod.fcFalling')} icon="trending-down" tone="warning" index={2} />
        </View>
        <Text style={[styles.muted, { fontSize: 13 }]}>{t('prod.fcHint')}</Text>
      </Card>
      <Search value={query} onChange={onQuery} />
      <Card style={{ paddingVertical: space.xs }}>
        {items.length === 0 ? (
          <Text style={[styles.muted, { paddingVertical: space.md }]}>{t('prod.noMatch', { q: query })}</Text>
        ) : (
          items.map((p, i) => <ForecastRow key={p.product_id} p={p} last={i === items.length - 1} index={i} />)
        )}
      </Card>
      {test?.wape != null && test.baseline_wape != null ? (
        <TipRow icon="check-circle" tone="muted">
          {t('prod.fcTest', { err: `${Math.round(test.wape * 100)}%`, rule: `${Math.round(test.baseline_wape * 100)}%` })}
        </TipRow>
      ) : null}
    </FadeIn>
  );
}

function CountTile({ n, label, icon, tone, index }: { n: number; label: string; icon: React.ComponentProps<typeof Feather>['name']; tone: Tone; index: number }) {
  useTheme();
  const fg = tone === 'success' ? colors.success : tone === 'warning' ? colors.warning : colors.primary;
  return (
    <FadeIn delay={100 + index * 100} style={{ flex: 1, alignItems: 'center', gap: 4, backgroundColor: colors.trackSoft, borderRadius: 12, paddingVertical: space.md }}>
      <IconBubble icon={icon} tone={tone} size={30} pop />
      <Text style={{ fontSize: 22, fontWeight: '800', color: fg }}>{n}</Text>
      <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center' }}>{label}</Text>
    </FadeIn>
  );
}

/** Last week against next week as two small bars, so "more" or "less" is visible without reading numbers. */
function ForecastRow({ p, last, index }: { p: ProductForecastItem; last: boolean; index: number }) {
  useTheme();
  const { t } = useI18n();
  const has = HAS_FORECAST.has(p.status);
  const max = Math.max(p.total ?? 0, p.recent_total ?? 0, 0.001);
  return (
    <PressableScale
      accessibilityLabel={`${p.product_name ?? p.product_id}, ${has ? t('home.sold', { n: formatUnits(p.total) }) : t('prod.fcNone')}`}
      onPress={() => open(p.product_id)}
      style={{ paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, gap: 8 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.body, { fontWeight: '600' }]} numberOfLines={1}>
            {p.product_name ?? p.product_id}
          </Text>
          {p.category ? (
            <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={1}>
              {p.category}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          {has ? (
            <>
              <Text style={[styles.body, { fontWeight: '700' }]}>
                {p.status === 'share' ? '~' : ''}
                {formatUnits(p.total)}
              </Text>
              {p.status === 'share' ? (
                <Pill text={t('prod.fcRough')} />
              ) : (
                <ChangePill change={p.change_pct} flat={5} steadyText={t('pf.steady')} />
              )}
            </>
          ) : (
            <Pill text={t('prod.fcNone')} icon="slash" />
          )}
        </View>
        <Feather name="chevron-right" size={16} color={colors.muted} />
      </View>
      {has && p.recent_total != null ? (
        <View style={{ gap: 4 }}>
          <MiniBar label={t('prod.lastWeek')} value={p.recent_total} max={max} color={colors.barMuted} delay={Math.min(index, 12) * 45} />
          <MiniBar label={t('prod.nextWeek')} value={p.total ?? 0} max={max} color={colors.primary} delay={Math.min(index, 12) * 45 + 120} />
        </View>
      ) : null}
    </PressableScale>
  );
}

function MiniBar({ label, value, max, color, delay }: { label: string; value: number; max: number; color: string; delay: number }) {
  useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Text style={{ fontSize: 11, color: colors.muted, width: 104 }} numberOfLines={1}>
        {label}
      </Text>
      <View style={{ flex: 1 }}>
        <GrowBar pct={(value / max) * 100} color={color} delay={delay} height={6} />
      </View>
      <Text style={{ fontSize: 11, color: colors.muted, width: 36, textAlign: 'right' }}>{formatUnits(value)}</Text>
    </View>
  );
}
