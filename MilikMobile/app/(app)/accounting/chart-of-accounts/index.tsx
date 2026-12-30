// Chart of accounts: a read-only lookup (setup stays on the web). One request brings every account with its
// current balance; search (code, name, class) runs on the phone as you type. Accounts are grouped by type with
// tap-to-collapse headers showing each group's count and total. Inactive (removed) accounts are left out.
// Tap an account for its activity.
import { useCallback, useMemo, useState } from 'react';
import { Text, StyleSheet, SectionList, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, ListRow, RowSeparator, EmptyState, ErrorState, Notice, listStyles, theme, longList,
} from '../../../../components/milik';
import { usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';

type Account = {
  _id: string;
  code: string;
  name: string;
  type: string;   // asset|liability|equity|income|expense
  subGroup?: string;
  balance: number;
  isActive?: boolean;
  /** sits on the other side to its type on purpose (accumulated depreciation, bad-debt allowance) */
  isContra?: boolean;
};

const TYPE_ORDER = ['asset', 'liability', 'equity', 'income', 'expense'];
const TYPE_LABEL: Record<string, string> = {
  asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses',
};

// the whole chart comes back as one array (no pages)
const parse = (data: any) => ({ rows: (Array.isArray(data) ? data : []) as Account[], pages: 1 });
const NO_PARAMS = {};
// groups closed by hand stay closed while the app is open
const closedGroups = new Set<string>();

export default function ChartOfAccountsScreen() {
  const router = useRouter();
  const list = usePmsList<Account>({ path: '/chart-of-accounts', params: NO_PARAMS, limit: 5000, parse });
  useReloadOnFocus(list.reload);
  const [search, setSearch] = useState('');
  const [closed, setClosed] = useState(() => new Set(closedGroups));

  const toggle = useCallback((type: string) => {
    setClosed(prev => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type); else next.add(type);
      closedGroups.clear(); next.forEach(t => closedGroups.add(t));
      return next;
    });
  }, []);

  const q = search.trim().toLowerCase();
  const sections = useMemo(() => {
    const byType = new Map<string, Account[]>();
    for (const a of list.items) {
      if (a.isActive === false) continue;
      if (q && !`${a.code} ${a.name} ${a.subGroup ?? ''}`.toLowerCase().includes(q)) continue;
      const key = TYPE_ORDER.includes(a.type) ? a.type : 'asset';
      if (!byType.has(key)) byType.set(key, []);
      byType.get(key)!.push(a);
    }
    return TYPE_ORDER.filter(t => byType.has(t)).map(t => {
      const rows = byType.get(t)!.sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
      return {
        key: t, title: TYPE_LABEL[t], count: rows.length,
        total: rows.reduce((s, a) => s + Number(a.balance || 0), 0),
        // searching opens every group, so a match is never hidden
        open: !!q || !closed.has(t),
        data: !q && closed.has(t) ? [] : rows,
      };
    });
  }, [list.items, q, closed]);

  const renderItem = useCallback(({ item }: { item: Account }) => (
    <ListRow
      title={item.name}
      subtitle={`${item.code}${item.subGroup ? ` · ${item.subGroup}` : ''}${item.isContra ? ' · contra' : ''}`}
      amount={fmtKES(item.balance)}
      // below zero on an ordinary account is the wrong side: worth a look
      amountTone={Number(item.balance) < 0 && !item.isContra ? 'danger' : undefined}
      chevron
      onPress={() => router.push(`/accounting/chart-of-accounts/${item._id}` as any)}
    />
  ), [router]);

  const header = <SearchBar value={search} onChangeText={setSearch} placeholder="Search by code or name" />;

  if (list.loading) return <Screen>{header}<MilikLoader fullscreen /></Screen>;
  if (list.error && !list.items.length) return <Screen>{header}<ErrorState message={list.error} onRetry={list.retry} /></Screen>;

  return (
    <Screen>
      {header}
      {list.error ? <Notice tone="danger" text={list.error} /> : null}
      <SectionList
        sections={sections}
        keyExtractor={(item) => item._id}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled
        ItemSeparatorComponent={RowSeparator}
        {...longList}
        refreshing={list.refreshing}
        onRefresh={list.refresh}
        renderSectionHeader={({ section }) => (
          <Pressable
            onPress={q ? undefined : () => toggle(section.key)}
            style={({ pressed }) => [styles.sectionHead, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityState={{ expanded: section.open }}
            accessibilityLabel={`${section.title}, ${section.count} accounts`}
          >
            {!q ? <Ionicons name={section.open ? 'chevron-down' : 'chevron-forward'} size={14} color={theme.color.textMuted} /> : null}
            <Text style={[theme.type.overline, { flex: 1 }]}>{section.title} <Text style={styles.sectionCount}>· {section.count}</Text></Text>
            <Text style={styles.sectionTotal}>{fmtKES(section.total)}</Text>
          </Pressable>
        )}
        renderItem={renderItem}
        ListEmptyComponent={
          <EmptyState icon="file-tray-outline" title="No accounts found" message={q ? 'No account matches your search.' : undefined} />
        }
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  sectionHead:  {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm,
    backgroundColor: color.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border,
  },
  sectionCount: { fontSize: 12, fontWeight: '400', color: color.textMuted, fontVariant: ['tabular-nums'] },
  sectionTotal: { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
