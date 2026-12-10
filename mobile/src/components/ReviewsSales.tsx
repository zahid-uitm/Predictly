import Feather from '@expo/vector-icons/Feather';
import { Text, View } from 'react-native';

import { useReviewSalesLinkQuery } from '@/api/api';
import type { MenuMention, ReviewSalesLink } from '@/api/types';
import { ChangePill, Medal } from '@/components/friendly';
import { Card, styles } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { useI18n } from '@/i18n';
import { formatDate, formatNumber, formatPct, formatRM } from '@/lib/format';
import { FadeIn } from '@/lib/motion';
import { useTheme } from '@/theme';

const SHOW_ITEMS = 8;
const SHOW_WEEKS = 12;

/** What reviews say next to what sells: menu items customers mention, and weekly mood against sales. */
export function ReviewsSales() {
  useTheme();
  const { data } = useReviewSalesLinkQuery();
  if (!data || !data.has_sales) return null;
  return (
    <>
      {data.items.length > 0 ? <MenuItems items={data.items} /> : null}
      {data.weeks.length > 0 ? <MoodAndSales d={data} /> : null}
    </>
  );
}

function MenuItems({ items }: { items: MenuMention[] }) {
  useTheme();
  const { t } = useI18n();
  // An item customers complain about whose sales are also falling is worth a look first.
  const watch = items.find((i) => i.negative > i.positive && i.negative > 0 && (i.sales_change ?? 0) < -5);
  return (
    <Card title={t('rs.itemsTitle')}>
      {watch ? (
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <Feather name="alert-circle" size={16} color={colors.warning} style={{ marginTop: 2 }} />
          <Text style={[styles.body, { flex: 1 }]}>
            {t('rs.watch', { item: watch.item, n: formatNumber(watch.negative), pct: formatNumber(Math.abs(watch.sales_change ?? 0)) })}
          </Text>
        </View>
      ) : null}
      {items.slice(0, SHOW_ITEMS).map((i, n) => {
        const quote = i.example_bad ?? i.example_good;
        return (
          <FadeIn
            key={i.item}
            delay={n * 50}
            style={{ gap: 4, paddingTop: n === 0 ? 0 : space.sm, borderTopWidth: n === 0 ? 0 : 1, borderTopColor: colors.border }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              {i.rank != null ? <Medal rank={i.rank} size={24} /> : null}
              <Text style={[styles.body, { fontWeight: '700', flex: 1 }]} numberOfLines={1}>
                {i.item}
              </Text>
              <ChangePill change={i.sales_change} flat={2} steadyText={t('rs.steady')} />
            </View>
            <Text style={styles.muted}>
              {t(i.mentions === 1 ? 'rs.mention1' : 'rs.mentions', { n: formatNumber(i.mentions) })}
              {' · '}
              <Text style={{ color: colors.success }}>{t('asp.good', { n: formatNumber(i.positive) })}</Text>
              {i.negative > 0 ? (
                <>
                  {' · '}
                  <Text style={{ color: colors.warning }}>{t('asp.bad', { n: formatNumber(i.negative) })}</Text>
                </>
              ) : null}
            </Text>
            <Text style={styles.muted}>
              {i.rank != null ? t('rs.rank', { rank: formatNumber(i.rank), total: formatNumber(i.products_total) }) + ' · ' : ''}
              {t('rs.sales28', { amount: formatRM(i.sales_28d) })}
            </Text>
            {quote ? (
              <Text style={[styles.muted, { fontStyle: 'italic' }]} numberOfLines={2}>
                “{quote}”
              </Text>
            ) : null}
          </FadeIn>
        );
      })}
      <Text style={styles.muted}>{t('rs.itemsNote')}</Text>
    </Card>
  );
}

/** Each week: how customers felt (top, green up / amber down) and sales against the usual level (bottom). */
function MoodAndSales({ d }: { d: ReviewSalesLink }) {
  useTheme();
  const { t } = useI18n();
  const weeks = d.weeks.slice(-SHOW_WEEKS);
  const most = Math.max(10, ...weeks.map((w) => Math.abs(w.sales_vs_usual ?? 0)));
  const H = 28;
  const link = d.link;

  let finding: string;
  if (!link) {
    finding = d.weeks_compared < d.min_weeks
      ? t('rs.needWeeks', { n: formatNumber(d.weeks_compared), min: formatNumber(d.min_weeks) })
      : t('rs.noVariation');
  } else if (link.strength === 'none') {
    finding = t('rs.noLink', { weeks: formatNumber(d.weeks_compared) });
  } else {
    finding = t(link.direction === 'together' ? 'rs.together' : 'rs.opposite', {
      strength: t(`rs.${link.strength}`),
      r: link.r.toFixed(2),
      weeks: formatNumber(d.weeks_compared),
    }) + ' ' + t(link.p_value < 0.05 ? 'rs.notChance' : 'rs.maybeChance');
  }

  return (
    <Card title={t('rs.weeksTitle')}>
      <Text style={styles.body}>{finding}</Text>
      {link && link.complaint_weeks > 0 && link.after_complaints != null && link.after_others != null ? (
        <Text style={styles.muted}>
          {t('rs.afterComplaints', {
            n: formatNumber(link.complaint_weeks),
            bad: formatPct(link.after_complaints),
            other: formatPct(link.after_others),
          })}
        </Text>
      ) : null}

      {weeks.some((w) => w.sales_vs_usual != null) ? (
      <View style={{ gap: 2 }}>
        <Bars values={weeks.map((w) => w.avg_polarity * 100)} max={100} height={H} good={colors.success} bad={colors.warning} />
        <View style={{ height: 1, backgroundColor: colors.border }} />
        <Bars values={weeks.map((w) => w.sales_vs_usual)} max={most} height={H} good={colors.primary} bad={colors.barMuted} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 11, color: colors.muted }}>{formatDate(weeks[0].week, false)}</Text>
          <Text style={{ fontSize: 11, color: colors.muted }}>{formatDate(weeks[weeks.length - 1].week, false)}</Text>
        </View>
      </View>
      ) : null}
      {weeks.some((w) => w.sales_vs_usual != null) ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          <Legend color={colors.success} text={t('rs.legendMood')} />
          <Legend color={colors.primary} text={t('rs.legendSales')} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
        <Feather name="info" size={15} color={colors.muted} style={{ marginTop: 2 }} />
        <Text style={[styles.muted, { flex: 1 }]}>{t('rs.caveat')}</Text>
      </View>
    </Card>
  );
}

/** A row of thin columns growing up (good colour) or down (bad colour) from the middle. */
function Bars({ values, max, height, good, bad }: { values: (number | null)[]; max: number; height: number; good: string; bad: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 3, height: height * 2 }}>
      {values.map((v, i) => {
        const h = v == null ? 0 : Math.max(2, (Math.min(Math.abs(v), max) / max) * height);
        return (
          <View key={i} style={{ flex: 1, justifyContent: 'center' }}>
            <View style={{ height, justifyContent: 'flex-end' }}>
              {v != null && v >= 0 ? <View style={{ height: h, backgroundColor: good, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} /> : null}
            </View>
            <View style={{ height }}>
              {v != null && v < 0 ? <View style={{ height: h, backgroundColor: bad, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 }} /> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: color }} />
      <Text style={{ fontSize: 12, color: colors.muted }}>{text}</Text>
    </View>
  );
}
