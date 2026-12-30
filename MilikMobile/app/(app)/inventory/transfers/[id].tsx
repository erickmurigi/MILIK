// One stock transfer: its lines, then the next step. Dispatch takes the stock out of the sender (in transit); receive
// puts what arrived into the receiver (a part delivery leaves the rest in transit); cancel returns anything still in transit.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import Modal from '../../../../components/milik/Modal';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, IconButton, TextField, ErrorState, SheetFoot, theme,
} from '../../../../components/milik';
import { milikAlert } from '../../../../components/milik/dialog';
import { SerialTicks } from '../../../../components/milik/serialSheet';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { cleanDecimal, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  TRANSFER_STATUS, canCancelTransfer, canDispatchTransfer, canEditTransfer, canReceiveTransfer, fmtQty, invError, nameOf, toNum,
  serialsText, transferPending, transferReceiveBody, transferSerialsPending, transferValue, userName, type StockTransfer,
} from '../../../../utils/inventory';

export default function TransferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApprovals();

  const [t, setT] = useState<StockTransfer | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const actingRef = useRef(false);
  const [recvOpen, setRecvOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, string>>({});
  // serial lines: the units ticked as arrived (their number is the quantity)
  const [ticks, setTicks] = useState<Record<string, string[]>>({});

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get(`/inventory/transfers/${id}`);
      setT(data?.data ?? null);
      setError(data?.data ? null : 'Transfer not found.');
    } catch (e) {
      setError(invError(e, 'Could not load the transfer.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);
  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const act = async (call: () => Promise<unknown>, failMsg: string, after?: () => void) => {
    if (actingRef.current) return;
    actingRef.current = true; setActing(true);
    try { await call(); after?.(); }
    catch (e) { milikAlert('Not done', invError(e, failMsg)); }
    finally { actingRef.current = false; setActing(false); load('silent'); }
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!t) return <Screen><ErrorState message={error ?? 'Transfer not found.'} onRetry={() => load('initial')} /></Screen>;

  const sc = TRANSFER_STATUS[t.status] ?? TRANSFER_STATUS.draft;
  const lines = t.lines ?? [];
  const pendingLines = lines.filter(l => transferPending(l) > 0);
  const from = nameOf(t.fromLocation) || 'the sender';
  const to = nameOf(t.toLocation) || 'the receiver';

  const mayEdit = canEditTransfer(t.status) && can('inv-transfers', 'create', 'inventory');
  const mayDispatch = canDispatchTransfer(t.status) && can('inv-transfers', 'dispatch', 'inventory');
  const mayReceive = canReceiveTransfer(t.status) && can('inv-transfers', 'receive', 'inventory');
  const mayCancel = canCancelTransfer(t.status) && can('inv-transfers', 'create', 'inventory');
  const any = mayEdit || mayDispatch || mayReceive || mayCancel;
  const lockedOut = !any && (canEditTransfer(t.status) || canReceiveTransfer(t.status));

  const dispatch = () => milikAlert('Dispatch transfer', `Send these items from ${from} to ${to}? They leave ${from}'s stock now and show as in transit until received.`, [
    { text: 'Not yet', style: 'cancel' },
    { text: 'Dispatch', onPress: () => act(() => api.post(`/inventory/transfers/${t._id}/dispatch`), 'Could not dispatch the transfer.') },
  ]);
  const cancel = () => milikAlert('Cancel transfer', t.status === 'draft' ? `Cancel ${t.transferNumber}?` : `Cancel ${t.transferNumber}? Anything still in transit goes back into ${from}.`, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Cancel transfer', style: 'destructive', onPress: () => act(() => api.post(`/inventory/transfers/${t._id}/cancel`), 'Could not cancel the transfer.') },
  ]);
  const openReceive = () => {
    setRows(Object.fromEntries(pendingLines.map(l => [l._id, String(transferPending(l))])));
    setTicks(Object.fromEntries(pendingLines.filter(l => l.serials?.length).map(l => [l._id, transferSerialsPending(l)])));
    setRecvOpen(true);
  };
  const submitReceive = () => {
    const over = pendingLines.find(l => toNum(rows[l._id] ?? '') > transferPending(l) + 1e-9);
    if (over) { milikAlert('Too many', `${nameOf(over.product)}: only ${fmtQty(transferPending(over))} still in transit.`); return; }
    const body = transferReceiveBody(pendingLines.map(l => (l.serials?.length
      ? { lineId: l._id, qty: (ticks[l._id] ?? []).length, serials: ticks[l._id] ?? [] }
      : { lineId: l._id, qty: toNum(rows[l._id] ?? '') })));
    if (!body.lines.length) { milikAlert('Nothing to receive', 'Enter a quantity above zero on at least one line.'); return; }
    const units = body.lines.reduce((s, l) => s + l.qtyReceived, 0);
    milikAlert('Receive transfer', `Receive ${fmtQty(units)} unit${units === 1 ? '' : 's'} into ${to}?`, [
      { text: 'Back', style: 'cancel' },
      { text: 'Receive', onPress: () => act(() => api.post(`/inventory/transfers/${t._id}/receive`, body), 'Could not receive the transfer.', () => setRecvOpen(false)) },
    ]);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t.transferNumber || 'Transfer' }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}>
        <SummaryHeader
          overline={t.transferNumber}
          title={`${nameOf(t.fromLocation) || '—'} → ${nameOf(t.toLocation) || '—'}`}
          status={sc.label}
          statusTone={sc.tone}
          amount={t.status === 'draft' ? `${lines.length} item${lines.length === 1 ? '' : 's'}` : fmtKES(transferValue(t))}
          amountCaption={t.status === 'draft' ? 'cost is set when dispatched' : 'value at cost'}
          meta={[
            { icon: 'create-outline', text: t.createdAt ? `Created ${fmtDateTime(t.createdAt)}${userName(t.createdBy) ? ` by ${userName(t.createdBy)}` : ''}` : null },
            { icon: 'paper-plane-outline', text: t.dispatchedAt ? `Dispatched ${fmtDateTime(t.dispatchedAt)}${userName(t.dispatchedBy) ? ` by ${userName(t.dispatchedBy)}` : ''}` : null },
            { icon: 'checkmark-circle-outline', text: t.receivedAt ? `Received ${fmtDateTime(t.receivedAt)}${userName(t.receivedBy) ? ` by ${userName(t.receivedBy)}` : ''}` : null },
          ]}
        />
        <Section title="Items" padded={false}>
          {lines.map((l, i) => {
            const uom = l.product?.unitOfMeasure ? ` ${l.product.unitOfMeasure}` : '';
            const pend = transferPending(l);
            const done = t.status !== 'draft' && pend === 0 && Number(l.qtyReceived) > 0;
            return (
              <View key={l._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={l.product?.name ?? 'Deleted product'}
                  subtitle={`${l.product?.sku ? `${l.product.sku} · ` : ''}${fmtQty(l.qtyDispatched)}${uom}${l.unitCost ? ` @ ${fmtKES(l.unitCost)}` : ''}`}
                  meta={t.status === 'draft' ? (serialsText(l.serials) || null) : [
                    `${fmtQty(l.qtyReceived)} of ${fmtQty(l.qtyDispatched)} received`,
                    (l.batches ?? []).length ? (l.batches ?? []).map(b => `${b.batchNumber} ×${fmtQty(b.qty)}`).join(', ') : null,
                    serialsText(l.serials) || null,
                  ].filter(Boolean).join(' · ')}
                  amount={l.unitCost ? fmtKES(Number(l.qtyDispatched) * Number(l.unitCost)) : undefined}
                  status={done ? 'received' : pend > 0 && t.status !== 'cancelled' ? 'pending' : undefined}
                  statusLabel={done ? 'Received' : pend > 0 && t.status !== 'cancelled' ? 'In transit' : undefined}
                  statusTone={done ? 'success' : 'info'}
                />
              </View>
            );
          })}
        </Section>
        {t.notes ? <Section><KeyValue label="Notes" value={t.notes} last /></Section> : null}
      </ScrollView>

      {any || lockedOut ? (
        <ActionBar note={lockedOut ? "You don't have the right to move this transfer on." : undefined}>
          {mayCancel ? <Button title="Cancel" variant="danger" flex disabled={acting} onPress={cancel} /> : null}
          {mayEdit ? <Button title="Edit" icon="create-outline" variant="outline" flex disabled={acting}
            onPress={() => router.push({ pathname: '/inventory/transfers/form', params: { id: t._id } } as any)} /> : null}
          {mayDispatch ? <Button title="Dispatch" icon="paper-plane-outline" flex loading={acting} onPress={dispatch} /> : null}
          {mayReceive ? <Button title="Receive" icon="checkmark-done-outline" variant="approve" flex loading={acting} onPress={openReceive} /> : null}
        </ActionBar>
      ) : null}

      <Modal visible={recvOpen} animationType="slide" transparent onRequestClose={() => !acting && setRecvOpen(false)} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={styles.backdrop} onPress={() => !acting && setRecvOpen(false)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={[theme.type.title, { flex: 1 }]}>Receive at {to}</Text>
              <IconButton icon="close" label="Close" onPress={() => !acting && setRecvOpen(false)} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              <Text style={styles.help}>Quantities start at what is still in transit. Lower them if less arrived; the rest stays in transit.</Text>
              {pendingLines.map(l => (
                <View key={l._id} style={styles.recvLine}>
                  <Text style={styles.recvName} numberOfLines={1}>
                    {l.product?.name ?? 'Deleted product'}
                    <Text style={styles.recvSub}> · {fmtQty(transferPending(l))} {l.product?.unitOfMeasure ?? ''} in transit</Text>
                  </Text>
                  {l.serials?.length ? (
                    <View style={{ gap: 6 }}>
                      <Text style={styles.help}>Untick any unit that did not arrive ({(ticks[l._id] ?? []).length} of {transferPending(l)} ticked).</Text>
                      <SerialTicks options={transferSerialsPending(l)} value={ticks[l._id] ?? []} onChange={next => setTicks(x => ({ ...x, [l._id]: next }))} disabled={acting} />
                    </View>
                  ) : (
                    <TextField label="Received" keyboardType="decimal-pad" value={rows[l._id] ?? ''} placeholder="0"
                      onChangeText={v => setRows(r => ({ ...r, [l._id]: cleanDecimal(v) }))} />
                  )}
                </View>
              ))}
              <View style={styles.actions}>
                <Button title="Back" variant="outline" flex disabled={acting} onPress={() => setRecvOpen(false)} />
                <Button title="Review and receive" variant="approve" flex loading={acting} onPress={submitReceive} />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  backdrop:  { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:     { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: '92%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.sm },
  sheetBody: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.md },
  help:      { fontSize: 12.5, lineHeight: 18, color: color.textMuted },
  actions:   { flexDirection: 'row', gap: space.sm },
  recvLine:  { gap: space.sm, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  recvName:  { fontSize: 14, fontWeight: '600', color: color.text },
  recvSub:   { fontSize: 12, fontWeight: '400', color: color.textMuted },
});
