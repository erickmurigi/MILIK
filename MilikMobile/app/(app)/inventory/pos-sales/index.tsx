import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, ScrollView, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, StatStrip, StatusPill, ListRow, RowSeparator, KeyValue, Notice, Button, IconButton, TextField,
  EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
  SheetFoot,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtDateTime, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { fmtTime } from '../../../../utils/carwash';
import { pageOf } from '../../../../utils/sales';
import {
  SALE_FILTERS, dayParams, fmtQty, invError, normalizeSummary, payLabel, saleCustomer, serialsText, shiftDay,
  userName, voidBody, type PosSale, type SalesSummary,
} from '../../../../utils/inventory';
import { milikAlert } from '../../../../components/milik/dialog';

const parse = (data: any) => pageOf<PosSale>(data);

export default function POSSalesScreen() {
  const today = todayISO();
  const { can } = useApprovals();
  const [day,          setDay]          = useState(today);
  const [statusFilter, setStatusFilter] = useState('completed');
  const [search,       setSearch]       = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const [summary,        setSummary]        = useState<SalesSummary | null>(null);
  const [summaryFailed,  setSummaryFailed]  = useState(false);
  const sumReq = useRef(0);

  const [selected,  setSelected]  = useState<PosSale | null>(null);
  const [voiding,   setVoiding]   = useState(false);   // the reason box is showing
  const [reason,    setReason]    = useState('');
  const [busy,      setBusy]      = useState(false);
  const busyRef = useRef(false);

  const params = useMemo(() => ({
    ...dayParams(day),
    status: statusFilter || undefined,
    search: debounced || undefined,
  }), [day, statusFilter, debounced]);

  const list = usePmsList<PosSale>({ path: '/pos/sales', params, limit: 30, parse });

  const loadSummary = useCallback(async () => {
    const id = ++sumReq.current;
    try {
      const { data } = await api.get('/pos/sales/summary', { params: dayParams(day) });
      if (id !== sumReq.current) return;
      setSummary(normalizeSummary(data?.data));
      setSummaryFailed(false);
    } catch {
      if (id !== sumReq.current) return;
      setSummaryFailed(true);
    }
  }, [day]);

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useReloadOnFocus(useCallback(() => { list.reload(); loadSummary(); }, [list.reload, loadSummary]));

  const refreshAll = () => { list.refresh(); loadSummary(); };

  const closeDetail = () => { if (busyRef.current) return; setSelected(null); setVoiding(false); setReason(''); };

  const confirmVoid = () => {
    if (!selected || busyRef.current) return;
    if (!reason.trim()) { milikAlert('Reason needed', 'Say why this sale is being voided.'); return; }
    milikAlert(
      'Void sale',
      `Void ${selected.receiptNumber} (${fmtKES(selected.grandTotal)})?\n\nThe stock is returned to ${selected.location?.name ?? 'the location'} and the sale is reversed in the accounts. This cannot be undone.`,
      [
        { text: 'Keep sale', style: 'cancel' },
        {
          text: 'Void sale',
          style: 'destructive',
          onPress: async () => {
            if (busyRef.current) return;
            busyRef.current = true; setBusy(true);
            try {
              await api.post(`/pos/sales/${selected._id}/void`, voidBody(reason));
              busyRef.current = false; setBusy(false);
              setSelected(null); setVoiding(false); setReason('');
            } catch (e) {
              milikAlert('Not done', invError(e, 'The sale was not voided.'));
            } finally {
              busyRef.current = false; setBusy(false);
              list.reload(); loadSummary();   // it may already have been voided elsewhere
            }
          },
        },
      ],
    );
  };

  const renderItem = useCallback(({ item }: { item: PosSale }) => {
    const voided = item.status === 'voided';
    const methods = (item.payments ?? []).map(p => payLabel(p.method)).join(', ');
    const cashier = userName(item.cashier);
    return (
      <ListRow
        overline={item.receiptNumber ?? undefined}
        title={saleCustomer(item)}
        subtitle={[methods, cashier ? `by ${cashier}` : null].filter(Boolean).join(' · ') || null}
        meta={[
          fmtTime(item.createdAt),
          Number(item.totalDiscount) > 0 ? `discount ${fmtKES(item.totalDiscount)}` : null,
          Number(item.totalVat) > 0 ? `VAT ${fmtKES(item.totalVat)}` : null,
        ].filter(Boolean).join(' · ')}
        amount={fmtKES(item.grandTotal)}
        amountTone={voided ? 'neutral' : undefined}
        status={voided ? 'voided' : undefined}
        statusLabel={voided ? 'Voided' : undefined}
        statusTone="neutral"
        onPress={() => setSelected(item)}
      />
    );
  }, []);

  const isToday = day === today;
  const canVoid = can('pos-terminal', 'void', 'inventory');

  return (
    <Screen>
      <View style={styles.dateNav}>
        <Pressable style={styles.navBtn} onPress={() => setDay(d => shiftDay(d, -1))} hitSlop={6} accessibilityRole="button" accessibilityLabel="Previous day">
          <Ionicons name="chevron-back" size={20} color={theme.color.primary} />
        </Pressable>
        <Pressable style={styles.dayMid} onPress={() => setDay(today)} disabled={isToday} accessibilityRole="button" accessibilityLabel={isToday ? 'Today' : 'Go to today'}>
          <Text style={styles.dayMain}>{fmtDate(day + 'T00:00:00')}</Text>
          <Text style={styles.dayHint}>{isToday ? 'Today' : 'Tap for today'}</Text>
        </Pressable>
        <Pressable style={[styles.navBtn, isToday && { opacity: 0.3 }]} onPress={() => setDay(d => shiftDay(d, 1))} disabled={isToday}
          hitSlop={6} accessibilityRole="button" accessibilityLabel="Next day">
          <Ionicons name="chevron-forward" size={20} color={theme.color.primary} />
        </Pressable>
      </View>

      {summary ? (
        <StatStrip items={[
          { label: 'Sales', value: String(summary.count) },
          { label: 'Total', value: fmtKES(summary.grandTotal) },
          { label: 'VAT', value: fmtKES(summary.totalVat) },
          { label: 'Discounts', value: fmtKES(summary.totalDiscount) },
        ]} />
      ) : (
        <Text style={styles.sumMissing}>{summaryFailed ? 'Day totals could not be loaded.' : 'Loading totals…'}</Text>
      )}

      <SearchBar value={search} onChangeText={setSearch} placeholder="Receipt no., customer, phone" />
      <FilterTabs items={SALE_FILTERS} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={s => s._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={refreshAll} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="cart-outline"
                  title={debounced || statusFilter !== 'completed' ? 'No matches' : 'No sales on this day'}
                  message={debounced || statusFilter !== 'completed' ? 'No sales match your filters.' : undefined}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}

      {/* Sale detail + void */}
      <Modal visible={!!selected} animationType="slide" transparent onRequestClose={closeDetail} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={styles.backdrop} onPress={closeDetail} accessibilityLabel="Close" />
          {selected ? (
            <View style={styles.sheet}>
              <View style={styles.grip} />
              <View style={styles.sheetHead}>
                <View style={{ flex: 1 }}>
                  <Text style={theme.type.title}>{selected.receiptNumber}</Text>
                  <Text style={styles.sheetSub}>{fmtDateTime(selected.createdAt)}{selected.location?.name ? ` · ${selected.location.name}` : ''}</Text>
                </View>
                {selected.status === 'voided' ? <StatusPill label="Voided" tone="neutral" /> : null}
                <IconButton icon="close" label="Close" onPress={closeDetail} />
              </View>

              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
                {selected.status === 'voided' ? (
                  <Notice
                    tone="danger"
                    text={`Voided${selected.voidedAt ? ` ${fmtDateTime(selected.voidedAt)}` : ''}${userName(selected.voidedBy) ? ` by ${userName(selected.voidedBy)}` : ''}${selected.voidReason ? `: ${selected.voidReason}` : ''}`}
                  />
                ) : null}

                <Text style={styles.detailLine}>
                  {saleCustomer(selected)}{selected.customerName && selected.customerPhone ? ` · ${selected.customerPhone}` : ''}
                  {userName(selected.cashier) ? ` · Cashier ${userName(selected.cashier)}` : ''}
                </Text>

                <View style={styles.lines}>
                  {(selected.lines ?? []).map((l, i) => (
                    <View key={l._id ?? i} style={[styles.lineRow, i > 0 && styles.lineSep]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.lineName} numberOfLines={1}>{l.productName || 'Item'}</Text>
                        <Text style={styles.lineSub} numberOfLines={1}>
                          {fmtQty(l.qty)} × {fmtKES(l.unitPrice)}{Number(l.discount) > 0 ? ` (−${fmtKES(l.discount)} each)` : ''}{Number(l.vatRate) > 0 ? ` · VAT ${l.vatRate}%` : ''}
                        </Text>
                        {l.serials?.length ? <Text style={styles.lineSub}>{serialsText(l.serials, 20)}</Text> : null}
                      </View>
                      <Text style={styles.lineTotal}>{fmtKES(l.lineTotal)}</Text>
                    </View>
                  ))}
                </View>

                <View>
                  <KeyValue label="Subtotal" value={fmtKES(selected.subtotal)} />
                  {Number(selected.totalDiscount) > 0 ? <KeyValue label="Discount" value={`−${fmtKES(selected.totalDiscount)}`} /> : null}
                  {Number(selected.totalVat) > 0 ? <KeyValue label="VAT" value={fmtKES(selected.totalVat)} /> : null}
                  <KeyValue label="Total" value={fmtKES(selected.grandTotal)} strong />
                  {(selected.payments ?? []).map((p, i) => (
                    <KeyValue key={i} label={`Paid · ${payLabel(p.method)}${p.ref ? ` (${p.ref})` : ''}`} value={fmtKES(p.amount)} />
                  ))}
                  {Number(selected.change) > 0 ? <KeyValue label="Change" value={fmtKES(selected.change)} last /> : null}
                </View>
                {selected.notes ? <Text style={styles.detailLine}>{selected.notes}</Text> : null}

                {selected.status === 'completed' && canVoid ? (
                  voiding ? (
                    <View style={{ gap: space.sm }}>
                      <TextField
                        label="Reason for voiding"
                        required
                        value={reason}
                        onChangeText={setReason}
                        placeholder="e.g. Customer returned items, wrong product scanned"
                        multiline
                        maxLength={300}
                        autoFocus
                      />
                      <View style={styles.sheetActions}>
                        <Button title="Back" variant="outline" flex disabled={busy} onPress={() => { setVoiding(false); setReason(''); }} />
                        <Button title="Void this sale" variant="danger" flex loading={busy} disabled={!reason.trim()} onPress={confirmVoid} />
                      </View>
                    </View>
                  ) : (
                    <Button title="Void sale" icon="ban-outline" variant="danger" onPress={() => setVoiding(true)} />
                  )
                ) : null}
              </ScrollView>
              <SheetFoot />
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  dateNav:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, paddingHorizontal: space.sm, minHeight: 56 },
  navBtn:     { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dayMid:     { alignItems: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md },
  dayMain:    { fontSize: 15, fontWeight: '700', color: color.text },
  dayHint:    { fontSize: 11, fontWeight: '600', color: color.textMuted, marginTop: 1 },
  sumMissing: { fontSize: 12, color: color.textMuted, textAlign: 'center', paddingVertical: space.md, backgroundColor: color.surface },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '92%' },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetHead:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.xs },
  sheetSub:     { fontSize: 12, color: color.textMuted, marginTop: 2 },
  sheetBody:    { paddingHorizontal: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  sheetActions: { flexDirection: 'row', gap: space.sm },
  detailLine:   { fontSize: 13, lineHeight: 19, color: color.textSecondary },

  lines:     { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, paddingHorizontal: space.md },
  lineRow:   { flexDirection: 'row', gap: space.md, alignItems: 'center', paddingVertical: space.sm },
  lineSep:   { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineName:  { fontSize: 13.5, fontWeight: '600', color: color.text },
  lineSub:   { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  lineTotal: { fontSize: 13.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
