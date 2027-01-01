// One stock take: count each product, save as you go, review the differences, then post (stock and the books are corrected
// at once) or cancel. "Blind" hides what the system expects so the counter isn't led by it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, SummaryHeader, Section, KeyValue, StatStrip, RowSeparator, ActionBar, Button, ErrorState, EmptyState,
  TextField, FilterTabs, listStyles, theme, tones, longList,
} from '../../../../components/milik';
import { ToggleRow } from '../../../../components/milik/pickSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvProducts } from '../../../../services/inventoryLookups';
import { SerialSheet } from '../../../../components/milik/serialSheet';
import { cleanDecimal, fmtDate, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  TAKE_STATUS, fmtQty, invError, isCounted, nameOf, round3, signedQty, takeCountsBody, takeCountsOf, takeDirty, takeFigures, takeSerialsOf, userName,
  type StockTake, type TakeLine,
} from '../../../../utils/inventory';

const SHOW = [{ key: 'all', label: 'All' }, { key: 'todo', label: 'Not counted' }, { key: 'diff', label: 'Differences' }];

export default function StockTakeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApprovals();

  const [take, setTake] = useState<StockTake | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  // serial products: the units scanned on the shelf (their number is the count)
  const [serials, setSerials] = useState<Record<string, string[]>>({});
  const [savedSerials, setSavedSerials] = useState<Record<string, string[]>>({});
  const [scanFor, setScanFor] = useState<TakeLine | null>(null);
  // take lines don't say which products take serial numbers: the cached product list does (one request)
  const prods = useInvChoices(getInvProducts);
  const serialIds = useMemo(() => new Set(prods.rows.filter(p => p.serialized && p.trackStock !== false).map(p => p._id)), [prods.rows]);
  const [busy, setBusy] = useState<'save' | 'post' | 'cancel' | null>(null);
  const [blind, setBlind] = useState(false);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('all');

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get(`/inventory/stock-takes/${id}`);
      const t: StockTake | null = data?.data ?? null;
      setTake(t);
      setError(t ? null : 'Stock take not found.');
      if (t) {
        const c = takeCountsOf(t.lines ?? []); setSaved(c); setCounts(c);
        const sn = takeSerialsOf(t.lines ?? []); setSavedSerials(sn); setSerials(sn);
      }
    } catch (e) {
      setError(invError(e, 'Could not load the stock take.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);
  useEffect(() => { load('initial'); }, [load]);

  const lines = useMemo(() => take?.lines ?? [], [take]);
  const counting = take?.status === 'counting';
  const canCount = counting && can('inv-stock-takes', 'create', 'inventory');
  const canPost = counting && can('inv-stock-takes', 'post', 'inventory');
  const dirty = takeDirty(takeCountsBody(counts, saved, serials, savedSerials));
  const fig = useMemo(() => takeFigures(lines, counts), [lines, counts]);

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => lines.filter(l => {
    const v = counts[String(l.product)];
    if (show === 'todo' && isCounted(v)) return false;
    if (show === 'diff') {
      if (!isCounted(v)) return false;
      if (!round3(Number(v) - Number(l.currentQty ?? l.expectedQty ?? 0))) return false;
    }
    return !q || [l.productName, l.sku, l.barcode].some(x => String(x || '').toLowerCase().includes(q));
  }), [lines, counts, show, q]);

  const setCount = useCallback((pid: string, t: string) => setCounts(c => ({ ...c, [pid]: t })), []);
  const setScanned = (pid: string, list: string[]) => {
    setSerials(x => ({ ...x, [pid]: list }));
    setCounts(c => ({ ...c, [pid]: String(list.length) }));
  };

  const saveCounts = async (): Promise<boolean> => {
    const body = takeCountsBody(counts, saved, serials, savedSerials);
    if (!takeDirty(body)) return true;
    await api.patch(`/inventory/stock-takes/${id}/counts`, body);
    setSaved({ ...counts });
    setSavedSerials({ ...serials });
    return true;
  };

  const save = async () => {
    if (busy) return;
    setBusy('save');
    try { await saveCounts(); load('refresh'); }
    catch (e) { milikAlert('Not saved', invError(e, 'Could not save the counts')); }
    finally { setBusy(null); }
  };

  const doPost = async (rule: 'skip' | 'zero') => {
    setBusy('post');
    try {
      await saveCounts();
      await api.post(`/inventory/stock-takes/${id}/post`, { uncountedRule: rule });
      await load('refresh');
    } catch (e) {
      milikAlert('Not posted', invError(e, 'Could not post the stock take'));
    } finally { setBusy(null); }
  };

  const post = () => {
    if (busy) return;
    if (!fig.counted) { milikAlert('Nothing counted', 'Enter at least one count before posting.'); return; }
    const uncounted = fig.lines - fig.counted;
    const line = (f: typeof fig.skip) => `${f.changed} product${f.changed === 1 ? '' : 's'} change: +${fmtKES(f.valueUp)} / -${fmtKES(f.valueDown)}`;
    const zeroFirst = take?.uncountedRule === 'zero';
    milikAlert(
      'Post stock take',
      `${fig.counted} of ${fig.lines} counted.\n\nLeave uncounted as they are: ${line(fig.skip)}.` +
        (uncounted ? `\nSet uncounted to zero: ${line(fig.withZero)}.` : '') +
        '\n\nStock is corrected to the counts and the differences post to the accounts. This cannot be undone.',
      uncounted ? [
        { text: 'Back', style: 'cancel' },
        { text: zeroFirst ? 'Post, uncounted = 0' : 'Post, leave uncounted', onPress: () => doPost(zeroFirst ? 'zero' : 'skip') },
        { text: zeroFirst ? 'Post, leave uncounted' : 'Post, uncounted = 0', style: 'destructive', onPress: () => doPost(zeroFirst ? 'skip' : 'zero') },
      ] : [
        { text: 'Back', style: 'cancel' },
        { text: 'Post', onPress: () => doPost('skip') },
      ],
    );
  };

  const cancel = () => {
    if (busy) return;
    milikAlert('Cancel stock take', 'Throw away this count? Stock is not changed.', [
      { text: 'Keep counting', style: 'cancel' },
      {
        text: 'Cancel take', style: 'destructive', onPress: async () => {
          setBusy('cancel');
          try { await api.post(`/inventory/stock-takes/${id}/cancel`); await load('refresh'); }
          catch (e) { milikAlert('Not cancelled', invError(e, 'Could not cancel the stock take')); }
          finally { setBusy(null); }
        },
      },
    ]);
  };

  const renderItem = useCallback(({ item }: { item: TakeLine }) => {
    const pid = String(item.product);
    const v = counts[pid] ?? '';
    const expected = Number(counting ? item.currentQty ?? item.expectedQty : item.expectedAtPost ?? item.expectedQty ?? 0);
    const diff = counting ? (isCounted(v) ? round3(Number(v) - expected) : null) : item.variance ?? null;
    const uom = item.unitOfMeasure ? ` ${item.unitOfMeasure}` : '';
    return (
      <View style={styles.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>{item.productName}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {[item.sku, blind && counting ? null : `system ${fmtQty(expected)}${uom}`].filter(Boolean).join(' · ') || ' '}
          </Text>
          {diff && !(blind && counting) ? (
            <Text style={[styles.diff, { color: diff > 0 ? tones.success.fg : tones.danger.fg }]}>
              {signedQty(diff)}{uom} · {fmtKES(Math.abs(diff) * Number(item.unitCost || 0))}
            </Text>
          ) : null}
        </View>
        {canCount && (serialIds.has(pid) || pid in serials) ? (
          <Pressable onPress={() => setScanFor(item)} style={styles.scan} accessibilityRole="button" accessibilityLabel={`Scan the units of ${item.productName}`}>
            <Ionicons name="barcode-outline" size={16} color={theme.color.primary} />
            <Text style={styles.scanTxt}>{pid in serials ? fmtQty(serials[pid].length) : 'Scan'}</Text>
          </Pressable>
        ) : canCount ? (
          <TextField value={v} onChangeText={t => setCount(pid, cleanDecimal(t))} keyboardType="decimal-pad" placeholder="Count"
            containerStyle={styles.count} accessibilityLabel={`Count for ${item.productName}`} />
        ) : (
          <Text style={styles.counted}>{isCounted(item.countedQty) ? fmtQty(item.countedQty) : '—'}</Text>
        )}
      </View>
    );
  }, [counts, counting, blind, canCount, setCount, serialIds, serials]);

  if (loading) return <MilikLoader fullscreen />;
  if (!take) return <Screen><ErrorState message={error ?? 'Stock take not found.'} onRetry={() => load('initial')} /></Screen>;

  const sc = TAKE_STATUS[take.status] ?? TAKE_STATUS.counting;
  const header = (
    <View style={styles.head}>
      <View style={styles.pad}>
      <SummaryHeader
        overline={take.takeNumber}
        title={nameOf(take.location) || 'Location'}
        subtitle={take.category ? nameOf(take.category) : 'All products'}
        status={sc.label}
        statusTone={sc.tone}
        amount={take.status === 'posted' ? fmtKES(take.varianceValue ?? 0) : `${fig.counted} / ${fig.lines}`}
        amountCaption={take.status === 'posted' ? 'net difference' : 'counted'}
        meta={[
          { icon: 'calendar-outline', text: take.startedAt ? `Started ${fmtDateTime(take.startedAt)}` : null },
          { icon: 'person-outline', text: userName(take.createdBy) || null },
          { icon: 'checkmark-circle-outline', text: take.postedAt ? `Posted ${fmtDate(take.postedAt)} by ${userName(take.postedBy) || '—'}` : null },
        ]}
      />
      {counting && !blind ? (
        <StatStrip items={[
          { label: 'Changes', value: String(fig.skip.changed) },
          { label: 'Gain', value: fmtKES(fig.skip.valueUp), tone: fig.skip.valueUp ? 'success' : undefined },
          { label: 'Loss', value: fmtKES(fig.skip.valueDown), tone: fig.skip.valueDown ? 'danger' : undefined },
        ]} />
      ) : null}
      {counting ? (
        <Section>
          <ToggleRow label="Blind count" hint="Hide what the system expects while counting." value={blind} onChange={setBlind} last />
        </Section>
      ) : null}
      {take.notes ? <Section><KeyValue label="Notes" value={take.notes} last /></Section> : null}
      </View>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Product, SKU, barcode" />
      <FilterTabs items={SHOW} value={show} onChange={setShow} />
    </View>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: take.takeNumber || 'Stock take' }} />
      <FlatList
        data={shown}
        keyExtractor={(l, i) => String(l._id ?? l.product ?? i)}
        renderItem={renderItem}
        extraData={counts}
        ItemSeparatorComponent={RowSeparator}
        ListHeaderComponent={header}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        {...longList}
        ListEmptyComponent={<EmptyState icon="search-outline" title="Nothing here" message={lines.length ? 'No products match.' : 'This take has no products.'} />}
      />
      {counting ? (
        <ActionBar note={!canCount ? "You don't have the right to count or post stock takes." : dirty ? 'Counts not saved yet' : undefined}>
          {canCount ? <Button title="Cancel" variant="danger" flex disabled={!!busy} loading={busy === 'cancel'} onPress={cancel} /> : null}
          {canCount ? <Button title="Save" variant="outline" flex disabled={!!busy || !dirty} loading={busy === 'save'} onPress={save} /> : null}
          {canCount ? <Button title="Post" icon="checkmark-done-outline" variant="approve" flex disabled={!!busy || !canPost} loading={busy === 'post'} onPress={post} /> : null}
        </ActionBar>
      ) : (
        <ActionBar>
          <Button title="Stock takes" variant="outline" flex onPress={() => router.back()} />
        </ActionBar>
      )}
      {scanFor ? (
        <SerialSheet mode="enter" title={scanFor.productName} subtitle="Scan every unit on the shelf (one IMEI per phone): the units scanned are the count"
          value={serials[String(scanFor.product)] ?? []} doneLabel="Use count"
          onClose={() => setScanFor(null)}
          onDone={list => { setScanned(String(scanFor.product), list); setScanFor(null); }} />
      ) : null}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  head:    { gap: space.md, paddingTop: space.lg },
  pad:     { paddingHorizontal: space.lg, gap: space.md },
  row:     { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface },
  name:    { fontSize: 14, fontWeight: '600', color: color.text },
  sub:     { fontSize: 12, color: color.textMuted, marginTop: 1, fontVariant: ['tabular-nums'] },
  diff:    { fontSize: 12, fontWeight: '700', marginTop: 2, fontVariant: ['tabular-nums'] },
  count:   { width: 96 },
  scan:    { width: 96, height: theme.control.height, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: color.primary, borderRadius: theme.radius.sm },
  scanTxt: { fontSize: 14, fontWeight: '700', color: color.primary, fontVariant: ['tabular-nums'] },
  counted: { fontSize: 14, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
