// New / edit stock transfer (saved as a draft): from, to, the items and how many. Nothing moves until it is dispatched.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, Section, TextField, FormFooter, Button, Notice, ErrorState, theme, tones,
} from '../../../../components/milik';
import { PickSheet, SelectField } from '../../../../components/milik/pickSheet';
import { SerialSheet } from '../../../../components/milik/serialSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvLocations, getSerialsInStock } from '../../../../services/inventoryLookups';
import { cleanDecimal } from '../../../../utils/pmsFormat';
import {
  canEditTransfer, fmtQty, invError, isSerialProduct, serialsText, transferBody, transferFormError, transferFormFrom,
  type Product, type StockTransfer, type TransferForm,
} from '../../../../utils/inventory';

const emptyLine = () => ({ product: '', qty: '', serials: [] as string[] });
type Sheet = { kind: 'from' } | { kind: 'to' } | { kind: 'product'; line: number } | { kind: 'serials'; line: number } | null;

export default function TransferFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = !!id;
  const { can } = useApprovals();
  const allowed = can('inv-transfers', 'create', 'inventory');

  const [form, setForm] = useState<TransferForm>({ fromLocation: '', toLocation: '', notes: '', lines: [emptyLine()] });
  const [orig, setOrig] = useState<StockTransfer | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const locs = useInvChoices(getInvLocations);
  const [stock, setStock] = useState<{ loc: string; rows: Product[] } | null>(null);

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    api.get(`/inventory/transfers/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        if (!data?.data) { setLoadError('Transfer not found.'); return; }
        setOrig(data.data);
        const f = transferFormFrom(data.data);
        setForm(f.lines.length ? f : { ...f, lines: [emptyLine()] });
      })
      .catch(e => { if (alive) setLoadError(invError(e, 'Could not load the transfer.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isEdit]);

  // what the sending location holds
  useEffect(() => {
    if (!form.fromLocation) return;
    let alive = true;
    api.get('/inventory/products', { params: { location: form.fromLocation, trackStock: 'true', active: 'true', limit: 1000 } })
      .then(({ data }) => { if (alive) setStock({ loc: form.fromLocation, rows: Array.isArray(data?.data) ? data.data : [] }); })
      .catch(() => { if (alive) setStock({ loc: form.fromLocation, rows: [] }); });
    return () => { alive = false; };
  }, [form.fromLocation]);

  const ready = !!stock && stock.loc === form.fromLocation;
  const byId = useMemo(() => new Map((ready ? stock!.rows : []).map(p => [p._id, p])), [ready, stock]);
  const productOptions = useMemo(() => (ready ? stock!.rows : [])
    .map(p => ({ key: p._id, label: p.name, sub: [p.sku, `${fmtQty(p.stockBalance)} here`, isSerialProduct(p) ? 'serial numbers' : null].filter(Boolean).join(' · ') })), [ready, stock]);
  const locName = (k: string) => locs.rows.find(l => l._id === k)?.name ?? '';

  const setLine = (i: number, patch: Partial<TransferForm['lines'][number]>) =>
    setForm(f => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => setForm(f => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [emptyLine()] }));

  const locked = isEdit && !!orig && !canEditTransfer(orig.status);
  const short = form.lines.find(l => l.product && ready && Number(l.qty) > Number(byId.get(l.product)?.stockBalance ?? 0));

  const save = async () => {
    if (saving || locked || !allowed) return;
    const err = transferFormError(form, ready ? byId : undefined);
    if (err) { milikAlert('Check the transfer', err); return; }
    setSaving(true);
    try {
      if (isEdit) {
        await api.put(`/inventory/transfers/${id}`, transferBody(form));
        router.back();
      } else {
        const { data } = await api.post('/inventory/transfers', transferBody(form));
        const newId = data?.data?._id;
        if (newId) router.replace(`/inventory/transfers/${newId}` as any); else router.back();
      }
    } catch (e) {
      milikAlert('Not saved', invError(e, 'Could not save the transfer'));
      setSaving(false);
    }
  };

  const title = isEdit ? `Edit ${orig?.transferNumber ?? 'transfer'}` : 'New transfer';
  if (loading) return <Screen><Stack.Screen options={{ title }} /><MilikLoader fullscreen /></Screen>;
  if (loadError) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={loadError} /></Screen>;

  const picked = sheet?.kind === 'product' ? form.lines[sheet.line] : null;
  const locOptions = locs.rows.map(l => ({ key: l._id, label: l.name }));
  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!allowed ? <Notice tone="warning" text="You don't have the right to create transfers." /> : null}
          {locked ? <Notice tone="warning" text="This transfer has been dispatched: it can no longer be edited." /> : null}
          <Section title="Route">
            <View style={styles.body}>
              <SelectField label="From" required value={locName(form.fromLocation)} disabled={locked} onPress={() => setSheet({ kind: 'from' })} />
              <SelectField label="To" required value={locName(form.toLocation)} disabled={locked} onPress={() => setSheet({ kind: 'to' })}
                error={form.fromLocation && form.fromLocation === form.toLocation ? 'Pick a different location' : null} />
              <TextField label="Notes" value={form.notes} onChangeText={v => setForm(f => ({ ...f, notes: v }))} placeholder="e.g. Restock for the weekend" editable={!locked} />
            </View>
          </Section>

          <Section title="Items">
            {!form.fromLocation ? <Text style={styles.empty}>Pick where the stock is coming from first.</Text> : form.lines.map((l, i) => {
              const p = byId.get(l.product);
              const over = !!p && Number(l.qty) > Number(p.stockBalance ?? 0);
              const serial = isSerialProduct(p);
              const units = l.serials ?? [];
              return (
                <View key={i} style={[styles.line, i > 0 && styles.lineSep]}>
                  <View style={{ flex: 1, gap: 6 }}>
                    <SelectField value={p?.name ?? (l.product ? (ready ? 'Not at this location' : 'Loading…') : '')} placeholder="Pick a product" disabled={locked}
                      onPress={() => setSheet({ kind: 'product', line: i })}
                      hint={p ? `${fmtQty(p.stockBalance)}${p.unitOfMeasure ? ` ${p.unitOfMeasure}` : ''} at ${locName(form.fromLocation)}` : undefined} />
                    {serial ? (
                      <SelectField value={units.length ? serialsText(units, 3) : ''} placeholder="Pick the units to send" disabled={locked}
                        onPress={() => setSheet({ kind: 'serials', line: i })} hint="Serial numbers: their number is the quantity." />
                    ) : null}
                  </View>
                  {serial ? (
                    <View style={[styles.qty, styles.qtyFixed]}><Text style={styles.qtyTxt}>{units.length}</Text></View>
                  ) : <TextField value={l.qty} onChangeText={v => setLine(i, { qty: cleanDecimal(v) })} keyboardType="decimal-pad" placeholder="Qty"
                    containerStyle={styles.qty} editable={!locked} error={over ? 'More than on hand' : null} />}
                  {!locked ? (
                    <Pressable onPress={() => removeLine(i)} hitSlop={8} style={styles.remove} accessibilityLabel={`Remove line ${i + 1}`}>
                      <Ionicons name="close" size={18} color={tones.danger.fg} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
            {form.fromLocation && !locked ? (
              <Pressable onPress={() => setForm(f => ({ ...f, lines: [...f.lines, emptyLine()] }))} style={styles.addLine} accessibilityRole="button">
                <Ionicons name="add" size={16} color={theme.color.primary} />
                <Text style={styles.link}>Add line</Text>
              </Pressable>
            ) : null}
          </Section>
          {short ? <Notice tone="warning" text="Some quantities are more than the sending location holds. Dispatch will be refused until stock is there." /> : null}
          <Text style={styles.foot}>Saved as a draft. Dispatching takes the stock out of the sender at its average cost; it is added to the receiver when received.</Text>
        </ScrollView>
        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={isEdit ? 'Save changes' : 'Save transfer'} icon="checkmark" flex loading={saving} disabled={locked || !allowed} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>

      <PickSheet visible={sheet?.kind === 'from'} title="From" options={locOptions} value={form.fromLocation}
        emptyText={locs.loaded ? 'No locations set up.' : 'Loading…'}
        onPick={k => setForm(f => (k === f.fromLocation ? f : { ...f, fromLocation: k, lines: f.lines.map(l => (l.serials?.length ? { ...l, serials: [], qty: '' } : l)) }))}
        onClose={() => setSheet(null)} />
      <PickSheet visible={sheet?.kind === 'to'} title="To" options={locOptions.filter(o => o.key !== form.fromLocation)} value={form.toLocation}
        emptyText={locs.loaded ? 'Set up a second location first.' : 'Loading…'} onPick={k => setForm(f => ({ ...f, toLocation: k }))} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet?.kind === 'product'} title="Product" options={productOptions} value={picked?.product}
        emptyText={ready ? 'Nothing stock-tracked here.' : 'Loading…'}
        onPick={k => { if (sheet?.kind === 'product') setLine(sheet.line, { product: k, serials: [], ...(isSerialProduct(byId.get(k)) ? { qty: '' } : {}) }); }} onClose={() => setSheet(null)} />
      {sheet?.kind === 'serials' && form.lines[sheet.line] ? (() => {
        const i = sheet.line;
        const l = form.lines[i];
        const from = form.fromLocation;
        return (
          <SerialSheet mode="pick" title={byId.get(l.product)?.name ?? 'Serial numbers'} subtitle={`Units on the shelf at ${locName(from) || 'the sender'}`}
            load={() => getSerialsInStock(l.product, from)} value={l.serials ?? []}
            onClose={() => setSheet(null)}
            onDone={list => { setLine(i, { serials: list, qty: list.length ? String(list.length) : '' }); setSheet(null); }} />
        );
      })() : null}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:    { paddingVertical: space.md, gap: space.md },
  empty:   { fontSize: 12.5, color: color.textMuted, paddingVertical: space.md },
  foot:    { fontSize: 11.5, lineHeight: 16, color: color.textMuted },
  link:    { fontSize: 12.5, fontWeight: '700', color: color.primary },
  line:    { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: space.md },
  lineSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  qty:     { width: 92 },
  qtyFixed: { height: theme.control.height, borderRadius: theme.radius.sm, backgroundColor: color.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  qtyTxt:  { fontSize: 15, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  remove:  { width: 28, height: 44, alignItems: 'center', justifyContent: 'center' },
  addLine: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});
