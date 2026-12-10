import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import type { ColumnInfo } from '@/api/types';
import { IconBubble, Pill } from '@/components/friendly';
import { Button, styles } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { useI18n, type TKey } from '@/i18n';
import { FadeIn, PressableScale } from '@/lib/motion';
import { useTheme } from '@/theme';

type IconName = React.ComponentProps<typeof Feather>['name'];

/** Which column of the file the owner chose for each field (null = none). */
export type Choice = Partial<Record<string, string | null>>;

/** The fields of one kind of file (sales, reviews), how to show them, and which are required. */
export interface ColumnSpec {
  fields: Record<string, { label: TKey; icon: IconName }>;
  /** Always shown. */
  main: string[];
  /** Shown when matched, or under "More columns". */
  extra: string[];
  /** Required fields the choice cannot supply (mirrors the backend's missing_* function). */
  missing: (c: Choice) => string[];
  /** Shown when this field is missing, e.g. "choose the item name, the item code, or both". */
  hint?: { field: string; text: TKey };
}

/** Sales files (backend/app/data/columns.py FIELDS). */
export const SALES_COLUMNS: ColumnSpec = {
  fields: {
    date: { label: 'colm.date', icon: 'calendar' },
    product_name: { label: 'colm.product_name', icon: 'coffee' },
    product_id: { label: 'colm.product_id', icon: 'tag' },
    quantity: { label: 'colm.quantity', icon: 'hash' },
    net_sales: { label: 'colm.net_sales', icon: 'dollar-sign' },
    gross_sales: { label: 'colm.gross_sales', icon: 'trending-up' },
    unit_price: { label: 'colm.unit_price', icon: 'credit-card' },
    discount: { label: 'colm.discount', icon: 'percent' },
    category: { label: 'colm.category', icon: 'grid' },
    outlet_id: { label: 'colm.outlet_id', icon: 'home' },
    transaction_id: { label: 'colm.transaction_id', icon: 'file-text' },
    promotion_flag: { label: 'colm.promotion_flag', icon: 'gift' },
    stock_on_hand: { label: 'colm.stock_on_hand', icon: 'package' },
  },
  main: ['date', 'product_name', 'product_id', 'quantity', 'net_sales'],
  extra: ['gross_sales', 'unit_price', 'discount', 'category', 'outlet_id', 'transaction_id', 'promotion_flag', 'stock_on_hand'],
  missing: (c) => {
    const out: string[] = [];
    if (!c.date) out.push('date');
    if (!c.product_name && !c.product_id) out.push('product_name');
    if (!c.quantity) out.push('quantity');
    if (!c.net_sales && !c.gross_sales && !c.unit_price) out.push('net_sales');
    return out;
  },
  hint: { field: 'product_name', text: 'colm.itemHint' },
};

/** Review files (backend/app/data/reviews.py REVIEW_FIELDS). */
export const REVIEW_COLUMNS: ColumnSpec = {
  fields: {
    date: { label: 'colm.date', icon: 'calendar' },
    text: { label: 'rev.colText', icon: 'message-square' },
    rating: { label: 'rev.colRating', icon: 'star' },
    platform: { label: 'rev.colPlatform', icon: 'globe' },
    review_id: { label: 'rev.colId', icon: 'hash' },
  },
  main: ['date', 'text', 'rating'],
  extra: ['platform', 'review_id'],
  missing: (c) => {
    const out: string[] = [];
    if (!c.date) out.push('date');
    if (!c.text && !c.rating) out.push('text');
    return out;
  },
  hint: { field: 'text', text: 'rev.textHint' },
};

/** Give `field` the column `header`, taking it away from any other field that had it. */
export function chooseColumn(c: Choice, field: string, header: string | null): Choice {
  const next: Choice = { ...c };
  if (header) {
    for (const f of Object.keys(next)) if (next[f] === header) next[f] = null;
  }
  next[field] = header;
  return next;
}

export function sameChoice(a: Choice, b: Choice): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] ?? null) !== (b[k] ?? null)) return false;
  return true;
}

/**
 * Which column of the owner's file is which field. Filled in automatically; the owner checks it, taps a field to
 * pick a different column, and checks the file again.
 */
export function ColumnCheck({
  spec,
  info,
  choice,
  onChange,
  dirty,
  onRecheck,
  checking,
}: {
  spec: ColumnSpec;
  info: ColumnInfo;
  choice: Choice;
  onChange: (c: Choice) => void;
  dirty: boolean;
  onRecheck: () => void;
  checking: boolean;
}) {
  useTheme();
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const missing = spec.missing(choice);
  const extraShown = spec.extra.filter((f) => more || choice[f]);
  const intro = dirty ? t('colm.edited') : info.source === 'saved' ? t('colm.saved') : info.source === 'owner' ? t('colm.owner') : t('colm.detected');

  function row(field: string) {
    const header = choice[field] ?? null;
    const isMissing = missing.includes(field);
    const unsure = !dirty && info.source === 'detected' && header && (info.confidence as Record<string, string>)[field] === 'low';
    const isOpen = open === field;
    return (
      <View key={field} style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        <PressableScale
          onPress={() => setOpen(isOpen ? null : field)}
          accessibilityRole="button"
          accessibilityLabel={`${t(spec.fields[field].label)}: ${header ?? t('colm.none')}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm }}
        >
          <IconBubble icon={spec.fields[field].icon} size={30} tone={isMissing ? 'warning' : header ? 'primary' : 'muted'} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.body, { fontWeight: '600' }]}>{t(spec.fields[field].label)}</Text>
            <Text style={{ fontSize: 13, color: header ? colors.text : colors.muted }} numberOfLines={1}>
              {header ? `“${header}”` : t('colm.none')}
              {header && info.samples?.[header] ? <Text style={{ color: colors.muted }}>{`  ·  ${info.samples[header]}`}</Text> : null}
            </Text>
          </View>
          {isMissing ? <Pill text={t('colm.needed')} tone="warning" icon="alert-circle" /> : unsure ? <Pill text={t('colm.check')} tone="warning" icon="eye" /> : null}
          <Feather name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </PressableScale>
        {isOpen ? (
          <FadeIn style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.md }}>
            {info.headers.map((h) => (
              <ColumnChip
                key={h}
                label={h}
                sample={info.samples?.[h]}
                on={header === h}
                onPress={() => {
                  onChange(chooseColumn(choice, field, h));
                  setOpen(null);
                }}
              />
            ))}
            <ColumnChip
              label={t('colm.noneChip')}
              on={!header}
              onPress={() => {
                onChange(chooseColumn(choice, field, null));
                setOpen(null);
              }}
            />
          </FadeIn>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ gap: space.sm, backgroundColor: colors.trackSoft, borderRadius: radius.md, padding: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <IconBubble icon="columns" size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>{t('colm.title')}</Text>
          <Text style={styles.muted}>{intro}</Text>
        </View>
      </View>
      <View>
        {spec.main.map(row)}
        {extraShown.map(row)}
      </View>
      {spec.hint && missing.includes(spec.hint.field) ? <Text style={styles.muted}>{t(spec.hint.text)}</Text> : null}
      <PressableScale
        onPress={() => setMore(!more)}
        accessibilityRole="button"
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 }}
      >
        <Feather name={more ? 'minus-circle' : 'plus-circle'} size={15} color={colors.primary} />
        <Text style={{ fontSize: 14, fontWeight: '600', color: colors.primary }}>{more ? t('colm.fewer') : t('colm.more')}</Text>
      </PressableScale>
      {dirty ? (
        <Button label={t('colm.recheck')} onPress={onRecheck} loading={checking} disabled={checking || missing.length > 0} />
      ) : checking ? (
        <ActivityIndicator color={colors.primary} />
      ) : null}
    </View>
  );
}

function ColumnChip({ label, sample, on, onPress }: { label: string; sample?: string; on: boolean; onPress: () => void }) {
  useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={on ? `${label} ✓` : label}
      style={{
        paddingHorizontal: space.md,
        paddingVertical: 6,
        borderRadius: radius.md,
        backgroundColor: on ? colors.primary : colors.card,
        borderWidth: 1,
        borderColor: on ? colors.primary : colors.border,
        maxWidth: '100%',
      }}
    >
      <Text style={{ fontSize: 14, fontWeight: on ? '700' : '500', color: on ? colors.onPrimary : colors.text }} numberOfLines={1}>
        {label}
      </Text>
      {sample ? (
        <Text style={{ fontSize: 12, color: on ? colors.onPrimary : colors.muted }} numberOfLines={1}>
          {sample}
        </Text>
      ) : null}
    </PressableScale>
  );
}
