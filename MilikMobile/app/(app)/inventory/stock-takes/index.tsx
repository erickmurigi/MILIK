// Stock takes (full physical counts): the list, and "Start stock take" which snapshots every tracked product at a
// location (optionally one category) for counting. One count at a time per location.
import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import Modal from '../../../../components/milik/Modal';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, StatStrip, Button, IconButton,
  TextField, SheetFoot, listStyles, theme, longList,
} from '../../../../components/milik';
import { PickSheet, SelectField, ToggleRow } from '../../../../components/milik/pickSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { getInvCategories, getInvLocations } from '../../../../services/inventoryLookups';
import { pageOf } from '../../../../utils/sales';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { TAKE_FILTERS, TAKE_STATUS, createTakeBody, invError, nameOf, type StockTake } from '../../../../utils/inventory';

const parse = (data: any) => ({ ...pageOf<StockTake>(data), extra: data?.summary ?? null });

export default function StockTakesScreen() {
  const router = useRouter();
  const { can } = useApprovals();
  const canStart = can('inv-stock-takes', 'create', 'inventory');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const params = useMemo(() => ({ status: status || undefined, search: debounced || undefined }), [status, debounced]);
  const list = usePmsList<StockTake, { counting: number; posted: number } | null>({ path: '/inventory/stock-takes', params, limit: 30, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  // start sheet
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<'location' | 'category' | null>(null);
  const [f, setF] = useState({ location: '', category: '', uncountedZero: false, notes: '' });
  const [saving, setSaving] = useState(false);
  const locs = useInvChoices(getInvLocations, open);
  const cats = useInvChoices(getInvCategories, open);

  const start = async () => {
    if (saving) return;
    if (!f.location) { milikAlert('Pick the location'); return; }
    setSaving(true);
    try {
      const { data } = await api.post('/inventory/stock-takes', createTakeBody(f));
      setOpen(false);
      const id = data?.data?._id;
      if (id) router.push(`/inventory/stock-takes/${id}` as any); else list.reload();
    } catch (e) {
      milikAlert('Not started', invError(e, 'Could not start the stock take'));
    } finally { setSaving(false); }
  };

  const renderItem = useCallback(({ item }: { item: StockTake }) => {
    const sc = TAKE_STATUS[item.status] ?? TAKE_STATUS.counting;
    const posted = item.status === 'posted';
    return (
      <ListRow
        overline={item.takeNumber}
        title={nameOf(item.location) || 'Location'}
        subtitle={[item.category ? nameOf(item.category) : 'All products', `${item.countedCount ?? 0} of ${item.lineCount ?? 0} counted`].join(' · ')}
        meta={posted ? `Posted ${fmtDate(item.postedAt)} · ${item.adjustedCount ?? 0} adjusted` : `Started ${fmtDate(item.startedAt)}`}
        amount={posted ? fmtKES(item.varianceValue ?? 0) : undefined}
        amountTone={posted && Number(item.varianceValue) < 0 ? 'danger' : undefined}
        status={item.status}
        statusLabel={sc.label}
        statusTone={sc.tone}
        chevron
        onPress={() => router.push(`/inventory/stock-takes/${item._id}` as any)}
      />
    );
  }, [router]);

  const s = list.extra;
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Take number" />
      <FilterTabs items={TAKE_FILTERS} value={status} onChange={setStatus} />
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={t => t._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={s ? <StatStrip items={[
              { label: 'Counting', value: String(s.counting), tone: s.counting ? 'warning' : undefined },
              { label: 'Posted', value: String(s.posted) },
              { label: 'Shown', value: String(list.total) },
            ]} /> : null}
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="clipboard-outline" title={status || debounced ? 'No matches' : 'No stock takes yet'}
                message={status || debounced ? 'No stock takes match your filters.' : 'Start one to count everything on the shelves and correct the system.'} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      {canStart ? <Fab label="Start stock take" onPress={() => { setF({ location: '', category: '', uncountedZero: false, notes: '' }); setOpen(true); }} /> : null}

      <Modal visible={open} animationType="slide" transparent onRequestClose={() => !saving && setOpen(false)} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={styles.backdrop} onPress={() => !saving && setOpen(false)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={[theme.type.title, { flex: 1 }]}>Start stock take</Text>
              <IconButton icon="close" label="Close" onPress={() => !saving && setOpen(false)} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              <Text style={styles.help}>Every stock-tracked product at the location is listed with what the system holds. Count the shelves, enter the counts, then post: the differences correct stock and post to the accounts.</Text>
              <SelectField label="Location" required value={locs.rows.find(l => l._id === f.location)?.name ?? ''} onPress={() => setPick('location')} />
              <SelectField label="Category" value={cats.rows.find(c => c._id === f.category)?.name ?? ''} placeholder="All products"
                onPress={() => setPick('category')} onClear={f.category ? () => setF(x => ({ ...x, category: '' })) : undefined} />
              <ToggleRow label="Uncounted items are zero" hint="Off: products you don't count are left as they are. On: they are set to zero when you post (a full wall-to-wall count)."
                value={f.uncountedZero} onChange={v => setF(x => ({ ...x, uncountedZero: v }))} last />
              <TextField label="Notes" value={f.notes} onChangeText={t => setF(x => ({ ...x, notes: t }))} placeholder="e.g. Year-end count" />
              <View style={styles.actions}>
                <Button title="Back" variant="outline" flex disabled={saving} onPress={() => setOpen(false)} />
                <Button title="Start counting" icon="clipboard-outline" flex loading={saving} onPress={start} />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
        <PickSheet visible={pick === 'location'} title="Location" options={locs.rows.map(l => ({ key: l._id, label: l.name }))} value={f.location}
          emptyText={locs.loaded ? 'No locations set up.' : 'Loading…'} onPick={k => setF(x => ({ ...x, location: k }))} onClose={() => setPick(null)} />
        <PickSheet visible={pick === 'category'} title="Category" options={cats.rows.map(c => ({ key: c._id, label: c.name }))} value={f.category}
          noneLabel="All products" emptyText={cats.loaded ? 'No categories.' : 'Loading…'} onPick={k => setF(x => ({ ...x, category: k }))} onClose={() => setPick(null)} />
      </Modal>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  backdrop:  { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:     { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: '92%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.sm },
  sheetBody: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.md },
  help:      { fontSize: 12.5, lineHeight: 18, color: color.textMuted },
  actions:   { flexDirection: 'row', gap: space.sm },
});
