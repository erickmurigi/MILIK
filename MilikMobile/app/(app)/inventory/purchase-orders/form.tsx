// New / edit purchase order: the web's InvPurchaseOrderForm. Supplier (their delivery time fills the expected date), where it
// is delivered, the items (with the supplier's own codes), "+ Add this supplier's low stock" and a running total.
// Prices are typed excl. VAT (new orders), incl. VAT or with no VAT; each line takes its product's VAT rate (editable).
// Opened from Low Stock with lines ready (fromLow=1), or from a supplier (supplier=<id>).
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, KeyValue, Notice, ErrorState, theme, tones,
} from '../../../../components/milik';
import { ChoiceChips, PickSheet, SelectField, ToggleRow } from '../../../../components/milik/pickSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvLocations, getInvProducts, getInvSuppliers } from '../../../../services/inventoryLookups';
import { cleanDecimal, fmtDate, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import {
  PO_VAT_MODES, canEditPO, emptyPoLine, expectedFromLead, fmtQty, idOf, invError, poBody, poCostLabel, poFormError, poFormFromOrder,
  poEffectiveMode, poLineMoney, poLineRate, poLineVat, poLineVatFrom, poTotals, supplierLowLines, takePoDraft, termsText, type LowStockRow, type PoForm, type PoFormLine, type PoVatMode, type PurchaseOrder,
} from '../../../../utils/inventory';

type Sheet = { kind: 'supplier' } | { kind: 'location' } | { kind: 'product'; line: number } | null;

export default function PurchaseOrderFormScreen() {
  const router = useRouter();
  const { id, supplier: presetSupplier, fromLow } = useLocalSearchParams<{ id?: string; supplier?: string; fromLow?: string }>();
  const isEdit = !!id;
  const { can } = useApprovals();
  const allowed = can('inv-purchase-orders', 'create', 'inventory');

  const sups = useInvChoices(getInvSuppliers);
  const locs = useInvChoices(getInvLocations);
  const prods = useInvChoices(getInvProducts);

  // from Low Stock: the lines (and the supplier when they all come from one)
  const [draft] = useState(() => (fromLow === '1' && !isEdit ? takePoDraft() : null));
  const [raw, setForm] = useState<PoForm>(() => ({
    supplier: draft?.supplier || presetSupplier || '',
    location: '',
    orderDate: todayISO(),
    expectedDate: '',
    notes: '',
    // supplier quotes are usually before VAT
    vatMode: 'exclusive',
    lines: draft?.lines.length ? draft.lines : [emptyPoLine()],
  }));
  const [po, setPo] = useState<PurchaseOrder | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [addingLow, setAddingLow] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  // until the expected date is touched, the supplier's delivery time fills it
  const [expTouched, setExpTouched] = useState(false);

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    api.get(`/inventory/purchase-orders/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        if (!data?.data) { setLoadError('Purchase order not found.'); return; }
        setPo(data.data);
        setForm(poFormFromOrder(data.data));
      })
      .catch((e) => { if (alive) setLoadError(invError(e, 'Could not load the purchase order.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isEdit]);

  // a lone location is picked for a new order; a preset supplier's delivery time fills the expected date once
  const form = useMemo(() => {
    if (isEdit) return raw;
    let f = raw.location || locs.rows.length !== 1 ? raw : { ...raw, location: locs.rows[0]._id };
    if (!f.expectedDate && !expTouched && f.supplier) {
      const exp = expectedFromLead(f.orderDate, sups.rows.find(x => x._id === f.supplier)?.leadTimeDays);
      if (exp) f = { ...f, expectedDate: exp };
    }
    return f;
  }, [isEdit, raw, locs.rows, sups.rows, expTouched]);

  const productById = useMemo(() => new Map(prods.rows.map(p => [p._id, p])), [prods.rows]);
  const supplier = sups.rows.find(s => s._id === form.supplier) ?? null;
  const supName = supplier?.name ?? (po?.supplier && typeof po.supplier === 'object' ? po.supplier.name ?? '' : '');
  const locName = locs.rows.find(l => l._id === form.location)?.name ?? (po?.location && typeof po.location === 'object' ? po.location.name ?? '' : '');

  const supOptions = useMemo(() => sups.rows.map(s => ({ key: s._id, label: s.name, sub: [termsText(s.paymentTermsDays), Number(s.leadTimeDays) > 0 ? `delivers in ${s.leadTimeDays} days` : null].filter(Boolean).join(' · ') })), [sups.rows]);
  const locOptions = useMemo(() => locs.rows.map(l => ({ key: l._id, label: l.name })), [locs.rows]);
  // services keep no stock, so they are never received on an order
  const productOptions = useMemo(() => prods.rows.filter(p => p.trackStock !== false).map(p => {
    const mine = !!form.supplier && idOf(p.preferredSupplier) === form.supplier;
    return {
      key: p._id,
      label: `${p.name}${mine ? ' ★' : ''}`,
      sub: [p.sku, p.supplierCode ? `their code ${p.supplierCode}` : null, `cost ${fmtKES(p.costPrice)}`].filter(Boolean).join(' · '),
    };
  }), [prods.rows, form.supplier]);

  const set = <K extends keyof PoForm>(k: K, v: PoForm[K]) => setForm(f => ({ ...f, [k]: v }));
  // the expected date follows the supplier's delivery time until it is set by hand (see `form`)
  const pickSupplier = (v: string) => set('supplier', v);
  const setLine = (i: number, k: 'product' | 'qty' | 'unitCost' | 'vatRate', v: string) => setForm(f => ({
    ...f,
    lines: f.lines.map((l, j) => {
      if (j !== i) return l;
      if (k === 'product') {
        const p = productById.get(v);
        return { ...l, product: v, unitCost: l.unitCost === '' && p ? String(p.costPrice ?? '') : l.unitCost, ...(p ? poLineVatFrom(p.vatRate) : {}) };
      }
      if (k === 'vatRate') return { ...l, vat: true, vatRate: v }; // the box only shows on a VAT line
      return { ...l, [k]: v };
    }),
  }));
  const setVatMode = (m: PoVatMode) => set('vatMode', m);
  // VAT on/off per line (an undecided Low Stock line takes its product's rate first)
  const setLineVat = (i: number, on: boolean) => setForm(f => ({
    ...f,
    lines: f.lines.map((l, j) => (j === i ? { ...l, ...poLineVat(l, productById.get(l.product)?.vatRate), vat: on } : l)),
  }));
  const removeLine = (i: number) => setForm(f => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [emptyPoLine()] }));

  const addLowStock = async () => {
    if (!form.supplier) { milikAlert('Pick the supplier first'); return; }
    setAddingLow(true);
    try {
      const { data } = await api.get('/inventory/stock-movements/low-stock');
      const items: LowStockRow[] = Array.isArray(data?.data) ? data.data : [];
      const add = supplierLowLines(items, form.supplier, form.lines.map(l => l.product));
      const fromThem = items.filter(i => idOf(i.product?.preferredSupplier) === form.supplier).length;
      if (!add.length) {
        milikAlert('Nothing to add', fromThem ? 'Everything low from this supplier is already on the order.' : 'Nothing from this supplier is low.');
        return;
      }
      setForm(f => ({ ...f, lines: [...f.lines.filter(l => l.product || l.qty), ...add] }));
    } catch (e) {
      milikAlert('Not loaded', invError(e, 'Could not load the low stock list'));
    } finally { setAddingLow(false); }
  };

  const productRate = (pid: string) => productById.get(pid)?.vatRate;
  const mode = poEffectiveMode(form, productRate);
  const withVat = mode !== 'none';
  const rateOf = (l: PoFormLine) => poLineRate(l, productRate(l.product));
  const totals = poTotals(form.lines, form.vatMode, productRate);
  const locked = isEdit && !!po && !canEditPO(po.status);

  const save = async () => {
    if (saving || locked || !allowed) return;
    const err = poFormError(form, productRate);
    if (err) { milikAlert('Check the order', err); return; }
    setSaving(true);
    try {
      const body = poBody(form, isEdit, productRate);
      if (isEdit) {
        await api.put(`/inventory/purchase-orders/${id}`, body);
        router.back();
      } else {
        const { data } = await api.post('/inventory/purchase-orders', body);
        const newId = data?.data?._id;
        if (newId) router.replace(`/inventory/purchase-orders/${newId}` as any);
        else router.back();
      }
    } catch (e) {
      milikAlert('Not saved', invError(e, 'Could not save the purchase order'));
      setSaving(false);
    }
  };

  const screenTitle = isEdit ? (po ? `Edit ${po.poNumber}` : 'Edit order') : 'New purchase order';
  if (loading) return <Screen><Stack.Screen options={{ title: screenTitle }} /><MilikLoader fullscreen /></Screen>;
  if (loadError) return <Screen><Stack.Screen options={{ title: screenTitle }} /><ErrorState message={loadError} /></Screen>;

  const pickedLine = sheet?.kind === 'product' ? form.lines[sheet.line] : null;
  return (
    <Screen>
      <Stack.Screen options={{ title: screenTitle }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!allowed ? <Notice tone="warning" text="You don't have the right to raise or change purchase orders." /> : null}
          {locked ? <Notice tone="warning" text="This order has deliveries or is closed: it can no longer be edited." /> : null}

          <Section title="Order details">
            <View style={styles.body}>
              <SelectField label="Supplier" required value={supName} onPress={() => setSheet({ kind: 'supplier' })} disabled={locked}
                hint={supplier ? `${termsText(supplier.paymentTermsDays)}${supplier.phone ? ` · ${supplier.phone}` : ''}` : undefined} />
              <SelectField label="Deliver to" required value={locName} onPress={() => setSheet({ kind: 'location' })} disabled={locked} />
              <FieldRow>
                <View style={{ flex: 1 }}><DateField label="Order date" value={form.orderDate} onChange={v => set('orderDate', v)} /></View>
                <View style={{ flex: 1 }}><DateField label="Expected delivery" optional value={form.expectedDate} onChange={v => { setExpTouched(true); set('expectedDate', v); }} /></View>
              </FieldRow>
              {supplier && Number(supplier.leadTimeDays) > 0 ? <Text style={styles.help}>They usually deliver in {supplier.leadTimeDays} days.</Text> : null}
              {withVat ? <View>
                <FieldLabel label="Prices typed are" />
                <ChoiceChips items={PO_VAT_MODES.map(m => ({ key: m.key, label: m.label, disabled: locked }))} value={form.vatMode} onChange={setVatMode} />
                <Text style={styles.help2}>{PO_VAT_MODES.find(m => m.key === form.vatMode)?.sub}. VAT on goods is claimed back, so stock is valued without it.</Text>
              </View> : null}
              <TextField label="Notes for the supplier" value={form.notes} onChangeText={t => set('notes', t)} placeholder="Printed on the order, e.g. deliver before noon" editable={!locked} />
            </View>
          </Section>

          <Section
            title="Items"
            right={!locked ? (
              <Pressable onPress={addLowStock} disabled={addingLow || !form.supplier} hitSlop={8} accessibilityRole="button">
                <Text style={[styles.link, (!form.supplier || addingLow) && { color: theme.color.textFaint }]}>{addingLow ? 'Checking…' : "+ Supplier's low stock"}</Text>
              </Pressable>
            ) : undefined}
          >
            {form.lines.map((l, i) => {
              const p = productById.get(l.product);
              const m = poLineMoney(l.qty || 0, l.unitCost || 0, rateOf(l), mode);
              const lv = poLineVat(l, productRate(l.product));
              return (
                <View key={i} style={[styles.line, i > 0 && styles.lineSep]}>
                  <View style={styles.lineHead}>
                    <Text style={styles.lineNo}>{i + 1}</Text>
                    <View style={{ flex: 1 }}>
                      <SelectField value={p ? p.name : l.product ? 'Product' : ''} placeholder="Pick a product" disabled={locked}
                        onPress={() => setSheet({ kind: 'product', line: i })}
                        hint={p ? [p.sku, p.supplierCode ? `their code ${p.supplierCode}` : null].filter(Boolean).join(' · ') || undefined : undefined} />
                    </View>
                    {!locked ? (
                      <Pressable onPress={() => removeLine(i)} hitSlop={8} style={styles.remove} accessibilityLabel={`Remove line ${i + 1}`}>
                        <Ionicons name="close" size={18} color={tones.danger.fg} />
                      </Pressable>
                    ) : null}
                  </View>
                  <FieldRow>
                    <TextField label={`Qty${p?.unitOfMeasure ? ` (${p.unitOfMeasure})` : ''}`} keyboardType="decimal-pad" value={l.qty} placeholder="0"
                      onChangeText={t => setLine(i, 'qty', cleanDecimal(t))} editable={!locked} />
                    <TextField label={poCostLabel(mode)} prefix="KES" keyboardType="decimal-pad" value={l.unitCost} placeholder="0.00"
                      onChangeText={t => setLine(i, 'unitCost', cleanDecimal(t))} editable={!locked} containerStyle={lv.vat ? { flex: 1.4 } : undefined} />
                    {lv.vat ? (
                      <TextField label="VAT %" keyboardType="decimal-pad" value={lv.vatRate} placeholder="16"
                        onChangeText={t => setLine(i, 'vatRate', cleanDecimal(t))} editable={!locked} containerStyle={{ flex: 0.7 }} />
                    ) : null}
                  </FieldRow>
                  <ToggleRow label="VAT charged on this item" value={!!lv.vat} onChange={on => setLineVat(i, on)} disabled={locked} last />
                  <Text style={styles.lineTotal}>
                    {withVat && l.product && !lv.vat ? 'No VAT · ' : withVat && m.vat ? `VAT ${fmtKES(m.vat)} · ` : ''}
                    {withVat ? 'Total incl. VAT ' : 'Line total '}<Text style={styles.lineTotalVal}>{fmtKES(m.gross)}</Text>
                  </Text>
                </View>
              );
            })}
            {!locked ? (
              <Pressable onPress={() => set('lines', [...form.lines, emptyPoLine()])} style={styles.addLine} accessibilityRole="button">
                <Ionicons name="add" size={16} color={theme.color.primary} />
                <Text style={styles.link}>Add line</Text>
              </Pressable>
            ) : null}
          </Section>

          <Section title="Order">
            {po ? <KeyValue label="PO number" value={po.poNumber} strong /> : null}
            <KeyValue label="Supplier" value={supName || '—'} />
            <KeyValue label="Terms" value={supplier ? termsText(supplier.paymentTermsDays) : '—'} />
            <KeyValue label="Deliver by" value={form.expectedDate ? fmtDate(form.expectedDate + 'T00:00:00') : '—'} />
            <KeyValue label="Items" value={String(totals.items)} />
            <KeyValue label="Units" value={fmtQty(totals.units)} />
            {withVat ? <KeyValue label="Before VAT" value={fmtKES(totals.net)} /> : null}
            {withVat ? <KeyValue label="VAT you can claim" value={fmtKES(totals.vat)} /> : null}
            <KeyValue label={withVat ? 'Order total incl. VAT' : 'Order total'} value={fmtKES(totals.total)} strong last />
          </Section>
          <Text style={styles.foot}>Saved as a draft. Nothing reaches stock or the books until you receive the goods against it. ★ marks this supplier&apos;s products.</Text>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={isEdit ? 'Save changes' : 'Save order'} icon="checkmark" flex loading={saving} disabled={locked || !allowed} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>

      <PickSheet visible={sheet?.kind === 'supplier'} title="Supplier" options={supOptions} value={form.supplier}
        emptyText={sups.loaded ? 'No suppliers yet. Add one first.' : 'Loading…'} onPick={pickSupplier} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet?.kind === 'location'} title="Deliver to" options={locOptions} value={form.location}
        emptyText={locs.loaded ? 'No locations set up.' : 'Loading…'} onPick={k => set('location', k)} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet?.kind === 'product'} title="Product" options={productOptions} value={pickedLine?.product}
        emptyText={prods.loaded ? 'No products yet.' : 'Loading…'}
        onPick={k => { if (sheet?.kind === 'product') setLine(sheet.line, 'product', k); }} onClose={() => setSheet(null)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:       { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:         { paddingVertical: space.md, gap: space.md },
  help:         { fontSize: 11.5, color: color.textMuted, marginTop: -space.sm },
  help2:        { fontSize: 11.5, lineHeight: 16, color: color.textMuted, marginTop: space.xs },
  link:         { fontSize: 12.5, fontWeight: '700', color: color.primary },
  foot:         { fontSize: 11.5, lineHeight: 16, color: color.textMuted },
  line:         { paddingVertical: space.md, gap: space.sm },
  lineSep:      { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineHead:     { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  lineNo:       { width: 18, paddingTop: 13, fontSize: 12, fontWeight: '700', color: color.textFaint },
  remove:       { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  lineTotal:    { fontSize: 12, color: color.textMuted, textAlign: 'right' },
  lineTotalVal: { fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  addLine:      { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});
