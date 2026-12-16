import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, StatStrip, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList } from '../../../../hooks/usePmsList';
import { fmtDate, todayISO } from '../../../../utils/pmsFormat';
import {
  addDaysISO, dayRange, fmtDuration, fmtTime, personName, recordsOf, type AttendanceRec,
} from '../../../../utils/hr';

const parse = (data: any) => recordsOf(data);

export default function AttendanceScreen() {
  const [date,   setDate]   = useState(todayISO());
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const listParams = useMemo(() => {
    const { from, to } = dayRange(date);   // the local day, not the UTC one
    return { from, to, search: debouncedSearch || undefined };
  }, [date, debouncedSearch]);

  const list = usePmsList<AttendanceRec>({ path: '/hr/attendance', params: listParams, limit: 50, parse });

  const isToday = date >= todayISO();

  // The counts describe the rows loaded so far (the header shows the server's total).
  const summary = useMemo(() => {
    let out = 0, still = 0, durSum = 0, durN = 0;
    for (const r of list.items) {
      if (r.checkOut) out++; else still++;
      if (r.duration) { durSum += r.duration; durN++; }
    }
    return { out, still, avg: durN ? durSum / durN : 0 };
  }, [list.items]);

  const renderItem = useCallback(({ item }: { item: AttendanceRec }) => {
    const emp   = typeof item.employee === 'object' ? item.employee : null;
    const still = !item.checkOut;
    const times = `In ${fmtTime(item.checkIn)}${item.checkOut ? ` · Out ${fmtTime(item.checkOut)} · ${fmtDuration(item.duration)}` : ''}`;
    const meta = [emp?.employeeNumber, item.note, item.source ? (item.source === 'ess' ? 'Self-service' : 'Added by admin') : null].filter(Boolean).join(' · ');
    return (
      <ListRow
        title={personName(emp)}
        subtitle={times}
        meta={meta || null}
        status={still ? 'still_in' : 'out'}
        statusLabel={still ? 'Still in' : 'Out'}
        statusTone={still ? 'warning' : 'success'}
      />
    );
  }, []);

  return (
    <Screen>
      <View style={styles.dateNav}>
        <Pressable style={[styles.navBtn]} onPress={() => setDate(d => addDaysISO(d, -1))} hitSlop={6} accessibilityRole="button" accessibilityLabel="Previous day">
          <Ionicons name="chevron-back" size={20} color={theme.color.primary} />
        </Pressable>
        <Pressable style={styles.dateMid} onPress={() => setDate(todayISO())} disabled={isToday} accessibilityRole="button" accessibilityLabel={isToday ? 'Today' : 'Go to today'}>
          <Text style={styles.dateMain}>{fmtDate(`${date}T00:00:00`)}</Text>
          <Text style={styles.todayLbl}>{isToday ? 'Today' : 'Tap for today'}</Text>
        </Pressable>
        <Pressable
          style={[styles.navBtn, isToday && { opacity: 0.3 }]}
          onPress={() => setDate(d => addDaysISO(d, 1))}
          disabled={isToday}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Next day"
        >
          <Ionicons name="chevron-forward" size={20} color={theme.color.primary} />
        </Pressable>
      </View>

      <SearchBar value={search} onChangeText={setSearch} placeholder="Employee name, number, department" />

      {!list.loading && list.items.length > 0 ? (
        <StatStrip items={[
          { label: 'Records', value: String(list.total || list.items.length) },
          { label: 'Out', value: String(summary.out), tone: 'success' },
          { label: 'Still in', value: String(summary.still), tone: summary.still > 0 ? 'warning' : undefined },
          { label: 'Avg time', value: fmtDuration(Math.round(summary.avg)) },
        ]} />
      ) : null}

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={r => r._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="time-outline"
                  title={debouncedSearch ? 'No matches' : 'No attendance'}
                  message={debouncedSearch ? 'No records match your search for this day.' : 'No one has checked in on this day.'}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  dateNav:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, paddingHorizontal: space.sm, minHeight: 56 },
  navBtn:   { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dateMid:  { alignItems: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md },
  dateMain: { fontSize: 15, fontWeight: '700', color: color.text },
  todayLbl: { fontSize: 11, fontWeight: '600', color: color.textMuted, marginTop: 1 },
});
