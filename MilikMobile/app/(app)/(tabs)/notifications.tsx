import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  FilterTabs, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme, tones,
  longList,
} from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { apiError, fmtDate as fmtAbsDate } from '../../../utils/pmsFormat';

type Notification = {
  _id:         string;
  type:        string;
  title:       string;
  message:     string;
  isRead:      boolean;
  priority:    string;
  createdAt:   string;
  relatedType: string;
  relatedId?:  string;
};

// Map notification type to icon + tone (tone carries status meaning only)
const TYPE_META: Record<string, { icon: string; tone: Tone }> = {
  // Types the server's Notification model actually allows
  payment_due:          { icon: 'receipt-outline',            tone: 'danger'  },
  maintenance_request:  { icon: 'construct-outline',          tone: 'warning' },
  tenant_move_in:       { icon: 'log-in-outline',             tone: 'success' },
  tenant_move_out:      { icon: 'log-out-outline',            tone: 'neutral' },
  system:               { icon: 'information-circle-outline', tone: 'brand'   },
  // Legacy keys kept for older records
  overdue_invoice:      { icon: 'receipt-outline',            tone: 'danger'  },
  pending_maintenance:  { icon: 'construct-outline',          tone: 'warning' },
  lease_expiry:         { icon: 'document-text-outline',      tone: 'warning' },
  unposted_receipt:     { icon: 'cash-outline',               tone: 'warning' },
  draft_voucher:        { icon: 'wallet-outline',             tone: 'neutral' },
  pending_statement:    { icon: 'newspaper-outline',          tone: 'brand'   },
  payment_received:     { icon: 'checkmark-circle-outline',   tone: 'success' },
  default:              { icon: 'notifications-outline',      tone: 'neutral' },
};

const PRIORITY_TONE: Record<string, Tone> = {
  high:   'danger',
  medium: 'warning',
  low:    'neutral',
};

/** Green identity band used as the header of a top-level tab (local; candidate for the shared kit). */
function TabHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <SafeAreaView edges={['top']} style={styles.band}>
      <StatusBar barStyle="light-content" backgroundColor={theme.color.primary} />
      <View style={styles.bandRow}>
        <Text style={styles.bandTitle} numberOfLines={1}>{title}</Text>
        {right}
      </View>
    </SafeAreaView>
  );
}

const fmtDate = (d: string) => {
  const diff = Date.now() - new Date(d).getTime();
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days  = Math.floor(diff / 86400000);
  if (mins < 1)   return 'Just now';
  if (mins < 60)  return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7)   return `${days}d ago`;
  return fmtAbsDate(d);
};

export default function NotificationsScreen() {
  const router = useRouter();
  const [items,       setItems]       = useState<Notification[]>([]);
  const [loading,     setLoading]     = useState(true);
  const [refreshing,  setRefreshing]  = useState(false);
  const [showUnread,  setShowUnread]  = useState(false);
  const [page,        setPage]        = useState(1);
  const [hasMore,     setHasMore]     = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [error,       setError]       = useState<string | null>(null);
  const reqRef = useRef(0);

  const LIMIT = 50;

  const load = useCallback(async (pg = 1, mode: 'initial' | 'refresh' | 'more' = 'initial') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    else if (mode === 'refresh') setRefreshing(true);
    else setLoadingMore(true);

    try {
      const params: Record<string, string> = { page: String(pg), limit: String(LIMIT) };
      if (showUnread) params.isRead = 'false';

      const { data } = await api.get('/notifications', { params });
      if (id !== reqRef.current) return;
      const rows: Notification[] = data.notifications ?? [];
      const pages: number | undefined = data.pagination?.pages;

      setItems(prev => {
        if (pg === 1) return rows;
        const seen = new Set(prev.map(n => n._id));
        return [...prev, ...rows.filter(n => !seen.has(n._id))];
      });
      setHasMore(pages ? pg < pages : rows.length === LIMIT);
      setPage(pg);
      setError(null);
      if (showUnread) setUnreadTotal(Number(data.pagination?.total ?? rows.length));
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(apiError(err, 'Could not load notifications.'));
    } finally {
      if (id === reqRef.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [showUnread]);

  // Server-side unread total (independent of how many pages are loaded)
  const loadUnreadTotal = useCallback(() => {
    api.get('/notifications', { params: { isRead: 'false', limit: '1' } })
      .then(({ data }) => setUnreadTotal(Number(data?.pagination?.total ?? 0)))
      .catch(() => {});
  }, []);

  useEffect(() => { load(1); }, [load]);
  useEffect(() => { loadUnreadTotal(); }, [loadUnreadTotal]);

  const markRead = async (item: Notification) => {
    if (!item.isRead) {
      try {
        await api.put(`/notifications/read/${item._id}`);
        setItems(prev => prev.map(n => n._id === item._id ? { ...n, isRead: true } : n));
        setUnreadTotal(t => Math.max(0, t - 1));
      } catch { /* fail silently */ }
    }
    // Jump straight to the maintenance request when the notification points at one.
    if (item.type === 'maintenance_request' && item.relatedId) {
      router.push(`/pms/maintenance/${item.relatedId}` as any);
    }
  };

  const markAllRead = async () => {
    try {
      await api.put('/notifications/read-all');
      setUnreadTotal(0);
      // In the "Unread" view everything just left the filter.
      setItems(prev => showUnread ? [] : prev.map(n => ({ ...n, isRead: true })));
    } catch (err) {
      setError(apiError(err, 'Could not mark notifications as read.'));
    }
  };

  const unreadCount = unreadTotal;

  const renderItem = ({ item }: { item: Notification }) => {
    const meta = TYPE_META[item.type] ?? TYPE_META.default;
    const t = tones[meta.tone];
    const dot = tones[PRIORITY_TONE[item.priority] ?? 'neutral'].fg;

    return (
      <Pressable
        style={({ pressed }) => [styles.row, !item.isRead && styles.rowUnread, pressed && styles.rowPressed]}
        onPress={() => markRead(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.isRead ? '' : 'Unread. '}${item.title}`}
      >
        <View style={[styles.iconBox, { backgroundColor: t.bg }]}>
          <Ionicons name={meta.icon as any} size={17} color={t.fg} />
        </View>

        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, !item.isRead && styles.rowTitleUnread]} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.rowMessage} numberOfLines={2}>{item.message}</Text>
        </View>

        <View style={styles.rowRight}>
          <Text style={styles.rowDate}>{fmtDate(item.createdAt)}</Text>
          {!item.isRead ? <View style={[styles.unreadDot, { backgroundColor: dot }]} /> : null}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.safe}>
      <TabHeader
        title="Notifications"
        right={unreadCount > 0 ? (
          <Pressable onPress={markAllRead} hitSlop={10} style={styles.markAllBtn} accessibilityRole="button">
            <Text style={styles.markAll}>Mark all read</Text>
          </Pressable>
        ) : null}
      />

      <FilterTabs
        items={[
          { key: 'all', label: 'All' },
          { key: 'unread', label: 'Unread', count: unreadCount > 0 ? unreadCount : undefined },
        ]}
        value={showUnread ? 'unread' : 'all'}
        onChange={k => setShowUnread(k === 'unread')}
      />

      {loading ? (
        <MilikLoader fullscreen />
      ) : error && items.length === 0 ? (
        <ErrorState message={error} onRetry={() => load(1)} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { load(1, 'refresh'); loadUnreadTotal(); }} tintColor={theme.color.primary} />
          }
          {...longList}
          onEndReached={() => { if (!loadingMore && hasMore) load(page + 1, 'more'); }}
          ListHeaderComponent={error ? <ErrorBanner message={error} onRetry={() => load(1, 'refresh')} /> : null}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            <EmptyState
              icon="notifications-outline"
              title={showUnread ? 'All caught up' : 'No notifications'}
              message={showUnread ? 'No unread notifications.' : 'Notifications will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}
    </View>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: color.background },
  band:      { backgroundColor: color.primary },
  bandRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, minHeight: 56 },
  bandTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },
  markAllBtn: { minHeight: 36, justifyContent: 'center' },
  markAll:   { fontSize: 13, fontWeight: '700', color: '#fff' },

  row:            { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 12, backgroundColor: color.surface, minHeight: 56 },
  rowUnread:      { backgroundColor: color.primaryTint },
  rowPressed:     { backgroundColor: color.pressed },
  iconBox:        { width: 34, height: 34, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  rowMain:        { flex: 1, minWidth: 0, gap: 2 },
  rowTitle:       { fontSize: 14, fontWeight: '600', color: color.text },
  rowTitleUnread: { fontWeight: '800' },
  rowMessage:     { fontSize: 12.5, color: color.textMuted, lineHeight: 18 },
  rowRight:       { alignItems: 'flex-end', gap: 6 },
  rowDate:        { fontSize: 11, color: color.textFaint },
  unreadDot:      { width: 8, height: 8, borderRadius: 4 },
});
