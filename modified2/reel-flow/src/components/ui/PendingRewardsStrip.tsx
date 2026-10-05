import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Clock } from 'lucide-react-native';
import { COLORS, RADIUS, SPACING } from '../../constants/theme';
import { VIBIcon } from './VIBIcon';
import { FadeInItem } from './FadeInItem';

export type PendingRow = {
  id: number;
  title: string;
  coins: number;
  status: 'PENDING' | 'CONFIRMED' | 'CREDITED' | 'REJECTED';
  at: string;
};

const STATUS_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  PENDING: { label: 'In review', color: COLORS.yellow, bg: COLORS.yellow_dim },
  CONFIRMED: { label: 'Approved', color: COLORS.yellow, bg: COLORS.yellow_dim },
  CREDITED: { label: 'Credited', color: COLORS.green, bg: COLORS.success_dim },
  REJECTED: { label: 'Not approved', color: COLORS.red, bg: COLORS.danger_dim },
};

/**
 * Shows claims that are waiting on a human.
 *
 * Both of this app's self-attested reward paths — offerwall task completions
 * and affiliate purchases — are verified manually by an operator before any
 * coins are credited. Neither had a user-facing surface: the offerwall task
 * simply disappeared from the list on claim, and an affiliate purchase left
 * no trace in the app at all. From the user's side that is indistinguishable
 * from the reward being silently dropped, which is the fastest way to lose
 * trust in a rewards product.
 */
export const PendingRewardsStrip: React.FC<{
  rows: PendingRow[];
  pendingCoins: number;
  emptyHint?: string;
  caption: string;
  title?: string;
  /** Label for PENDING rows (default "In review"). */
  pendingLabel?: string;
}> = ({ rows, pendingCoins, emptyHint, caption, title = 'Awaiting review', pendingLabel }) => {
  if (rows.length === 0) {
    return emptyHint ? <Text style={styles.emptyHint}>{emptyHint}</Text> : null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Clock size={14} color={COLORS.yellow} />
          <Text style={styles.headerTitle}>{title}</Text>
        </View>
        {pendingCoins > 0 && (
          <View style={styles.pendingPill}>
            <Text style={styles.pendingPillText}>{pendingCoins}</Text>
            <VIBIcon size={12} style={{ marginLeft: 3 }} />
          </View>
        )}
      </View>

      <Text style={styles.caption}>{caption}</Text>

      {rows.map((row, index) => {
        const base = STATUS_STYLE[row.status] ?? STATUS_STYLE.PENDING!;
        const style = row.status === 'PENDING' && pendingLabel ? { ...base, label: pendingLabel } : base;
        return (
          <FadeInItem key={row.id} index={index} style={styles.row}>
            <View style={styles.rowInner}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={1}>{row.title}</Text>
                <Text style={styles.rowDate}>{new Date(row.at).toLocaleDateString()}</Text>
              </View>
              <View style={styles.rowRight}>
                <View style={styles.coinRow}>
                  <Text style={styles.coinText}>{row.coins}</Text>
                  <VIBIcon size={11} style={{ marginLeft: 3 }} />
                </View>
                <View style={[styles.badge, { backgroundColor: style.bg }]}>
                  <Text style={[styles.badgeText, { color: style.color }]}>{style.label}</Text>
                </View>
              </View>
            </View>
          </FadeInItem>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: COLORS.bg_card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border_card,
    padding: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { color: COLORS.white, fontSize: 14, fontWeight: '800' },
  pendingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.yellow_dim,
    borderRadius: RADIUS.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pendingPillText: { color: COLORS.yellow, fontSize: 12, fontWeight: '800' },
  caption: { color: COLORS.white_55, fontSize: 12, marginTop: 6, marginBottom: 12, lineHeight: 17 },
  row: { marginBottom: 8 },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.bg_elevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  rowText: { flex: 1 },
  rowTitle: { color: COLORS.white, fontSize: 13, fontWeight: '600' },
  rowDate: { color: COLORS.white_30, fontSize: 11, marginTop: 2 },
  rowRight: { alignItems: 'flex-end', gap: 4 },
  coinRow: { flexDirection: 'row', alignItems: 'center' },
  coinText: { color: COLORS.white_80, fontSize: 13, fontWeight: '800' },
  badge: { borderRadius: RADIUS.full, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  emptyHint: { color: COLORS.white_30, fontSize: 12, textAlign: 'center', marginBottom: SPACING.lg },
});

export default PendingRewardsStrip;
