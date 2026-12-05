import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, Text, TextInput, View } from 'react-native';

import { useProductForecastsQuery, useProductsQuery } from '@/api/api';
import type { ProductForecastItem, ProductItem, ProductSort } from '@/api/types';
import { HAS_FORECAST, formatUnits } from '@/components/ProductForecast';
import { Banner, Button, Card, Loading, Screen, Segmented, Title, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { errorMessage, formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';
import { FadeIn } from '@/lib/motion';
import { useTheme } from '@/theme';

export default function ProductsScreen() {
  useTheme();
  const { t } = useI18n();
  const PERIODS = [
    { label: t('common.days7'), value: 7 },
    { label: t('common.days30'), value: 30 },
    { label: t('common.days90'), value: 90 },
  ];
  const SORTS: { label: string; value: ProductSort }[] = [
    { label: t('prod.sortSales'), value: 'revenue' },
    { label: t('prod.sortQty'), value: 'quantity' },
    { label: t('prod.sortGrowth'), value: 'growth' },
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
          <View style={{ gap: space.xs }}>
            <Text style={styles.label}>{t('prod.sortBy')}</Text>
            <Segmented options={SORTS} value={sort} onChange={setSort} />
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
              items.map((p, i) => <ProductRow key={p.product_id} p={p} days={days} last={i === items.length - 1} />)
            )}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function ProductRow({ p, days, last }: { p: ProductItem; days: number; last: boolean }) {
  useTheme();
  const { t } = useI18n();
  const up = p.growth_pct != null && p.growth_pct > 0;
  const down = p.growth_pct != null && p.growth_pct < 0;
  const tone = up ? colors.success : down ? colors.danger : colors.muted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${p.product_name ?? p.product_id}, ${formatRM(p.revenue)}, ${formatNumber(p.quantity)} units`}
      onPress={() => router.push({ pathname: '/product/[id]', params: { id: p.product_id, days: String(days) } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View
        style={{
          width: 30,
          height: 30,
          borderRadius: radius.sm,
          backgroundColor: colors.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>{p.rank}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.body, { fontWeight: '500' }]} numberOfLines={1}>
          {p.product_name ?? p.product_id}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={2}>
          {t('prod.rowSub', { sold: formatNumber(p.quantity), share: `${p.share_pct.toFixed(1)}%` })}
          {p.category ? ` · ${p.category}` : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={[styles.body, { fontWeight: '600' }]}>{formatRM(p.revenue)}</Text>
        {p.growth_pct != null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <Feather name={up ? 'arrow-up-right' : down ? 'arrow-down-right' : 'minus'} size={12} color={tone} />
            <Text style={{ fontSize: 12, color: tone }}>{formatPct(p.growth_pct)}</Text>
          </View>
        ) : (
          <Text style={{ fontSize: 12, color: colors.muted }}>{t('common.new')}</Text>
        )}
      </View>
      <Feather name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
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
  return (
    <FadeIn style={{ gap: space.lg }}>
      <Search value={query} onChange={onQuery} />
      <Text style={[styles.muted, { marginTop: -space.sm }]}>
        {t('prod.fcSubtitle', { start: formatDate(iso(1)), end: formatDate(iso(7)) })} {t('prod.fcHint')}
      </Text>
      <Card style={{ paddingVertical: space.xs }}>
        {items.length === 0 ? (
          <Text style={[styles.muted, { paddingVertical: space.md }]}>{t('prod.noMatch', { q: query })}</Text>
        ) : (
          items.map((p, i) => <ForecastRow key={p.product_id} p={p} last={i === items.length - 1} />)
        )}
      </Card>
      {test?.wape != null && test.baseline_wape != null ? (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {t('prod.fcTest', { err: `${Math.round(test.wape * 100)}%`, rule: `${Math.round(test.baseline_wape * 100)}%` })}
        </Text>
      ) : null}
    </FadeIn>
  );
}

function ForecastRow({ p, last }: { p: ProductForecastItem; last: boolean }) {
  useTheme();
  const { t } = useI18n();
  const has = HAS_FORECAST.has(p.status);
  const c = p.change_pct;
  const flat = c == null || Math.abs(c) < 5;
  const tone = flat ? colors.muted : c > 0 ? colors.success : colors.danger;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${p.product_name ?? p.product_id}, ${has ? t('home.sold', { n: formatUnits(p.total) }) : t('prod.fcNone')}`}
      onPress={() => router.push({ pathname: '/product/[id]', params: { id: p.product_id } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.body, { fontWeight: '500' }]} numberOfLines={1}>
          {p.product_name ?? p.product_id}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={1}>
          {p.recent_total != null ? t('pf.lastWeek', { n: formatUnits(p.recent_total) }) : ''}
          {p.category ? `${p.recent_total != null ? ' · ' : ''}${p.category}` : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        {has ? (
          <>
            <Text style={[styles.body, { fontWeight: '600' }]}>
              {p.status === 'share' ? '~' : ''}
              {formatUnits(p.total)}
            </Text>
            {p.status === 'share' ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('prod.fcRough')}</Text>
            ) : !flat ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Feather name={c > 0 ? 'arrow-up-right' : 'arrow-down-right'} size={12} color={tone} />
                <Text style={{ fontSize: 12, color: tone }}>{formatPct(c)}</Text>
              </View>
            ) : (
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('pf.steady')}</Text>
            )}
          </>
        ) : (
          <Text style={{ fontSize: 12, color: colors.muted }}>{t('prod.fcNone')}</Text>
        )}
      </View>
      <Feather name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
  );
}
