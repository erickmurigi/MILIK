// One serial number's story (warranty lookup): the unit (product, where it is, its status), the sale it went out on with
// the customer, and every move newest first. Two products can share a serial, so each unit gets its own block.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ErrorState, TextField, Button, milikAlert, theme } from '../../../../components/milik';
import { getSerialHistory, setSecondImei } from '../../../../services/inventoryLookups';
import { fmtDate, fmtDateTime } from '../../../../utils/pmsFormat';
import {
  MOVEMENT_STYLE, SERIAL_STATUS, cleanSerial, invError, isImei, nameOf, serialSaleText, userName, type SerialHistory,
} from '../../../../utils/inventory';

/** A dual-SIM phone's IMEI 2: added for stock received before the product took two IMEIs, or corrected. */
function SecondImei({ unit, onSaved }: { unit: SerialHistory; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(unit.serial2 ?? '');
  const [saving, setSaving] = useState(false);
  const code = cleanSerial(value);
  const why = !code ? '' : !isImei(code) ? (/^\d{15}$/.test(code) ? 'Wrong check digit' : 'An IMEI is 15 digits') : code === unit.serial ? 'Same as IMEI 1' : '';
  const save = async () => {
    if (saving || !code || why || !unit.product?._id) return;
    setSaving(true);
    try { await setSecondImei(String(unit.product._id), unit.serial, code); setOpen(false); onSaved(); }
    catch (e) { milikAlert('Not saved', invError(e, 'Could not save IMEI 2.')); }
    finally { setSaving(false); }
  };
  if (!open) return <Button title={unit.serial2 ? 'Correct IMEI 2' : 'Add IMEI 2'} variant="outline" compact icon="create-outline" onPress={() => setOpen(true)} />;
  return (
    <View style={{ gap: 6 }}>
      <TextField label="IMEI 2" value={value} onChangeText={setValue} placeholder="15 digits" keyboardType="number-pad" maxLength={15} error={why || undefined} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Cancel" variant="outline" flex onPress={() => setOpen(false)} />
        <Button title={saving ? 'Saving…' : 'Save'} flex onPress={save} disabled={saving || !code || !!why} />
      </View>
    </View>
  );
}

export default function SerialHistoryScreen() {
  const { serial: raw } = useLocalSearchParams<{ serial: string }>();
  const serial = cleanSerial(raw);
  const [units, setUnits] = useState<SerialHistory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try { setUnits(await getSerialHistory(serial)); setError(null); }
    catch (e) { setError(invError(e, 'Could not load this serial number.')); }
    finally { setRefreshing(false); }
  }, [serial]);
  useEffect(() => { load('initial'); }, [load]);

  if (!units && !error) return <MilikLoader fullscreen />;
  if (!units?.length) return <Screen><Stack.Screen options={{ title: serial }} /><ErrorState message={error ?? `No unit with serial ${serial}`} onRetry={() => load('initial')} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: serial }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}>
        {units.map(u => {
          const st = SERIAL_STATUS[u.status] ?? SERIAL_STATUS.in_stock;
          const moves = u.history ?? [];
          const sale = u.posSale;
          return (
            <View key={u._id} style={styles.unit}>
              <SummaryHeader
                overline={u.serial}
                title={u.product?.name || 'Product'}
                subtitle={u.product?.sku || undefined}
                status={st.label}
                statusTone={st.tone}
                meta={[
                  { icon: 'storefront-outline', text: nameOf(u.location) ? `${u.status === 'in_stock' ? 'At' : 'Last at'} ${nameOf(u.location)}` : null },
                  { icon: 'download-outline', text: u.receivedAt ? `Received ${fmtDate(u.receivedAt)}` : null },
                  { icon: 'receipt-outline', text: u.soldAt ? `Sold ${fmtDate(u.soldAt)}` : null },
                ]}
              />
              {u.serial2 || u.product?.serialKind === 'dual_imei' ? (
                <Section title="IMEIs">
                  <KeyValue label="IMEI 1" value={u.serial} />
                  <KeyValue label="IMEI 2" value={u.serial2 || 'Not recorded'} last={u.product?.serialKind !== 'dual_imei'} />
                  {u.product?.serialKind === 'dual_imei' ? <SecondImei key={u.serial2 ?? ''} unit={u} onSaved={() => load('refresh')} /> : null}
                </Section>
              ) : null}
              {sale ? (
                <Section title="Sale">
                  <KeyValue label="Receipt" value={sale.receiptNumber || '—'} />
                  <KeyValue label="Customer" value={sale.customerName || 'Walk-in'} />
                  {sale.customerPhone ? <KeyValue label="Phone" value={sale.customerPhone} /> : null}
                  <KeyValue label="Date" value={sale.createdAt ? fmtDateTime(sale.createdAt) : '—'} last />
                </Section>
              ) : null}
              <Section title="History" padded={false}>
                {moves.length === 0 ? <Text style={styles.muted}>No moves recorded.</Text> : moves.map((m, i) => {
                  const tc = MOVEMENT_STYLE[m.type] ?? MOVEMENT_STYLE.adjustment;
                  const by = userName(m.createdBy);
                  return (
                    <View key={m._id}>
                      {i > 0 ? <RowSeparator /> : null}
                      <ListRow
                        title={tc.label}
                        subtitle={[fmtDateTime(m.createdAt), nameOf(m.location), m.reference].filter(Boolean).join(' · ')}
                        meta={[m.sale ? serialSaleText(m.sale) : '', by ? `by ${by}` : '', m.notes].filter(Boolean).join(' · ') || null}
                        amount={m.qty > 0 ? 'In' : 'Out'}
                        amountTone={m.qty > 0 ? 'success' : 'danger'}
                      />
                    </View>
                  );
                })}
              </Section>
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  unit:   { gap: space.md },
  muted:  { fontSize: 13, color: color.textMuted, padding: space.lg },
});
