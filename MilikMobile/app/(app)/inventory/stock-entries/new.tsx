// New stock entry (the web's InvStockEntry): count corrections, write-offs, opening stock and customer returns, many
// lines at once. The server posts all lines or none. Opened from Expiring Stock with one batch ready to write off.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, Section, TextField, FieldRow, FormFooter, Button, KeyValue, Notice, theme, tones,
} from '../../../../components/milik';
import { ChoiceChips, PickSheet, SelectField } from '../../../../components/milik/pickSheet';
import { SerialSheet } from '../../../../components/milik/serialSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvLocations, getSerialsInStock } from '../../../../services/inventoryLookups';
import { cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import {
  ENTRY_TYPES, ENTRY_TYPE_KEYS, emptyEntryLine, entryChange, entryRight, entrySerialDir, entrySerialQty, entryTotals, fmtQty, invError,
  isSerialProduct, manualEntryBody, round3, serialKindOf, serialsText, signedQty, stockEntryFormError, type EntryLine, type EntryType, type Product, type StockEntryForm,
} from '../../../../utils/inventory';

type Params = { type?: string; location?: string; product?: string; qty?: string; batch?: string; notes?: string };

export default function StockEntryScreen() {
  const router = useRouter();
  const p = useLocalSearchParams<Params>();
  const { can } = useApprovals();
  const allowedType = (t: EntryType) => can('inv-stock', entryRight(t), 'inventory');

  const presetType = (ENTRY_TYPE_KEYS as string[]).includes(String(p.type)) ? (p.type as EntryType) : null;
  const firstType = presetType ?? ENTRY_TYPE_KEYS.find(allowedType) ?? 'adjustment';
  const [raw, setForm] = useState<StockEntryForm>(() => ({
    type: firstType,
    location: p.location || '',
    reference: '',
    notes: p.notes || '',
    lines: p.product ? [{ ...emptyEntryLine(), product: String(p.product), qty: p.qty || '', batch: p.batch || '' }] : [emptyEntryLine()],
  }));
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<{ kind: 'location' } | { kind: 'product'; line: number } | { kind: 'serials'; line: number } | null>(null);

  const locs = useInvChoices(getInvLocations);
  // tracked products with what each holds at the picked location
  const [stock, setStock] = useState<{ loc: string; rows: Product[] } | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);

  // a lone location is picked for you
  const form = useMemo(() => (raw.location || locs.rows.length !== 1 ? raw : { ...raw, location: locs.rows[0]._id }), [raw, locs.rows]);

  useEffect(() => {
    if (!form.location) return;
    let alive = true;
    api.get('/inventory/products', { params: { location: form.location, trackStock: 'true', active: 'true', limit: 1000 } })
      .then(({ data }) => { if (alive) { setStockError(null); setStock({ loc: form.location, rows: Array.isArray(data?.data) ? data.data : [] }); } })
      .catch(e => { if (alive) setStockError(invError(e, 'Could not load the products at this location.')); });
    return () => { alive = false; };
  }, [form.location]);

  const ready = !!stock && stock.loc === form.location;
  const products = useMemo(() => new Map((ready ? stock!.rows : []).map(x => [x._id, x])), [ready, stock]);
  const onHand = useMemo(() => (ready ? new Map(stock!.rows.map(x => [x._id, Number(x.stockBalance || 0)])) : null), [ready, stock]);
  const productOptions = useMemo(() => (ready ? stock!.rows : []).map(x => ({
    key: x._id, label: x.name,
    sub: [x.sku, `${fmtQty(x.stockBalance)} on hand`, x.trackBatches ? 'batches' : null, isSerialProduct(x) ? 'serial numbers' : null].filter(Boolean).join(' · '),
  })), [ready, stock]);

  const isCount = form.type === 'adjustment';
  const set = <K extends keyof StockEntryForm>(k: K, v: StockEntryForm[K]) => setForm(f => ({ ...f, [k]: v }));
  const setLine = (i: number, patch: Partial<EntryLine>) => setForm(f => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const setCounted = (i: number, t: string) => {
    const l = form.lines[i];
    const bal = onHand?.get(l.product) ?? 0;
    setLine(i, { counted: t, qty: t === '' ? '' : String(round3(Number(t) - bal)) });
  };
  const removeLine = (i: number) => setForm(f => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [emptyEntryLine()] }));
  const addAll = () => {
    if (!ready) return;
    setForm(f => {
      const have = new Set(f.lines.map(l => l.product).filter(Boolean));
      const add = stock!.rows.filter(x => !have.has(x._id)).map(x => ({ ...emptyEntryLine(), product: x._id }));
      return { ...f, lines: [...f.lines.filter(l => l.product), ...add] };
    });
  };
  // a serial line's units belong to one direction: changing the type starts them again
  const pickType = (t: EntryType) => setForm(f => ({
    ...f, type: t,
    lines: f.lines.map(l => (isSerialProduct(products.get(l.product))
      ? { ...l, counted: '', qty: '', serials: [], serialDir: 'in' as const }
      : { ...l, counted: t === 'adjustment' ? l.counted : '' })),
  }));
  const setSerials = (i: number, list: string[], dir: 'in' | 'out') => setLine(i, { serials: list, serialDir: dir, counted: '', qty: entrySerialQty(form.type, dir, list.length) });

  const totals = entryTotals(form, products);
  const typeOk = allowedType(form.type);
  const locName = locs.rows.find(l => l._id === form.location)?.name ?? '';

  const save = () => {
    if (saving || !typeOk) return;
    const err = stockEntryFormError(form, products, onHand);
    if (err) { milikAlert('Check the entry', err); return; }
    const body = manualEntryBody(form, products);
    const label = ENTRY_TYPES[form.type].label.toLowerCase();
    milikAlert(
      'Post stock entry',
      `Post this ${label} at ${locName || 'the location'}: ${body.lines.length} line${body.lines.length === 1 ? '' : 's'}?\n\nStock changes at once and the value posts to the accounts. All lines post together or none do.`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Post',
          onPress: async () => {
            setSaving(true);
            try {
              await api.post('/inventory/stock-movements', body);
              router.back();
            } catch (e) {
              milikAlert('Not posted', invError(e, 'Could not post the stock entry'));
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  const pickedLine = sheet?.kind === 'product' ? form.lines[sheet.line] : null;
  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title="Entry">
            <View style={styles.body}>
              <ChoiceChips
                items={ENTRY_TYPE_KEYS.map(k => ({ key: k, label: ENTRY_TYPES[k].label, disabled: !allowedType(k) }))}
                value={form.type}
                onChange={pickType}
              />
              <Text style={styles.help}>{ENTRY_TYPES[form.type].hint}</Text>
              {!typeOk ? <Notice tone="warning" text={`You don't have the right to post a ${ENTRY_TYPES[form.type].label.toLowerCase()}.`} /> : null}
              <SelectField label="Location" required value={locName} onPress={() => setSheet({ kind: 'location' })} />
              <FieldRow>
                <TextField label="Reference" value={form.reference} onChangeText={t => set('reference', t)} placeholder="Optional" maxLength={60} />
              </FieldRow>
              <TextField label="Reason" required value={form.notes} onChangeText={t => set('notes', t)}
                placeholder={form.type === 'writeoff' ? 'e.g. Expired, damaged in store' : form.type === 'adjustment' ? 'e.g. Monthly shelf count' : 'Why this stock is coming in'} />
            </View>
          </Section>

          <Section
            title="Items"
            right={isCount && ready ? (
              <Pressable onPress={addAll} hitSlop={8} accessibilityRole="button"><Text style={styles.link}>+ All products</Text></Pressable>
            ) : undefined}
          >
            {!form.location ? <Text style={styles.empty}>Pick the location first: the items list shows what is on hand there.</Text> : null}
            {stockError ? <Notice tone="danger" text={stockError} /> : null}
            {form.location ? form.lines.map((l, i) => {
              const prod = products.get(l.product);
              const bal = onHand?.get(l.product);
              const change = entryChange(form.type, l.qty);
              const uom = prod?.unitOfMeasure ? ` ${prod.unitOfMeasure}` : '';
              const adding = change > 0;
              const serial = isSerialProduct(prod);
              const dir = entrySerialDir(form.type, l);
              return (
                <View key={i} style={[styles.line, i > 0 && styles.lineSep]}>
                  <View style={styles.lineHead}>
                    <Text style={styles.lineNo}>{i + 1}</Text>
                    <View style={{ flex: 1 }}>
                      <SelectField value={prod?.name ?? (l.product ? (ready ? 'Not stock-tracked here' : 'Loading…') : '')} placeholder="Pick a product"
                        onPress={() => setSheet({ kind: 'product', line: i })}
                        hint={prod ? `${fmtQty(bal)}${uom} on hand${prod.trackBatches ? ' · batches' : ''}` : undefined} />
                    </View>
                    <Pressable onPress={() => removeLine(i)} hitSlop={8} style={styles.remove} accessibilityLabel={`Remove line ${i + 1}`}>
                      <Ionicons name="close" size={18} color={tones.danger.fg} />
                    </Pressable>
                  </View>
                  {serial ? (
                    <View style={{ gap: space.sm }}>
                      {isCount ? (
                        <ChoiceChips items={[{ key: 'in', label: 'Units found' }, { key: 'out', label: 'Units missing' }] as const} value={dir}
                          onChange={k => { if (k !== dir) setSerials(i, [], k); }} />
                      ) : null}
                      <SelectField label="Serial numbers" required value={(l.serials ?? []).length ? `${(l.serials ?? []).length} · ${serialsText(l.serials, 2)}` : ''}
                        placeholder={dir === 'out' ? 'Pick the units going out' : 'Scan the units coming in'} onPress={() => setSheet({ kind: 'serials', line: i })}
                        hint="One serial per unit: their number is the quantity." />
                      {adding ? (
                        <FieldRow>
                          <TextField label="Unit cost" prefix="KES" keyboardType="decimal-pad" value={l.unitCost}
                            placeholder={prod ? String(prod.costPrice ?? 0) : 'Avg'} onChangeText={t => setLine(i, { unitCost: cleanDecimal(t) })} />
                          <View style={{ flex: 1 }} />
                        </FieldRow>
                      ) : null}
                    </View>
                  ) : (
                  <FieldRow>
                    {isCount ? (
                      <TextField label="Counted" keyboardType="decimal-pad" value={l.counted} placeholder={bal !== undefined ? fmtQty(bal) : '0'}
                        onChangeText={t => setCounted(i, cleanDecimal(t))} />
                    ) : null}
                    <TextField
                      label={isCount ? 'Change (+/-)' : 'Qty'}
                      keyboardType={isCount ? 'numbers-and-punctuation' : 'decimal-pad'}
                      value={l.qty}
                      placeholder="0"
                      onChangeText={t => setLine(i, { qty: isCount ? t.replace(/[^\d.-]/g, '') : cleanDecimal(t), counted: '' })}
                    />
                    {adding ? (
                      <TextField label="Unit cost" prefix="KES" keyboardType="decimal-pad" value={l.unitCost}
                        placeholder={prod ? String(prod.costPrice ?? 0) : 'Avg'} onChangeText={t => setLine(i, { unitCost: cleanDecimal(t) })} />
                    ) : null}
                  </FieldRow>
                  )}
                  {prod?.trackBatches ? (
                    <FieldRow>
                      <TextField label="Batch" required={form.type === 'opening'} value={l.batch} onChangeText={t => setLine(i, { batch: t })}
                        placeholder={adding ? 'Batch number' : 'Blank = oldest first'} />
                      {adding ? (
                        <View style={{ flex: 1 }}><DateField label="Expiry" optional value={l.expiryDate} onChange={v => setLine(i, { expiryDate: v })} /></View>
                      ) : null}
                    </FieldRow>
                  ) : null}
                  {prod && change ? (
                    <Text style={styles.lineTotal}>
                      {signedQty(change)}{uom} → <Text style={styles.lineTotalVal}>{fmtQty(round3(Number(bal || 0) + change))}{uom}</Text> after
                    </Text>
                  ) : null}
                </View>
              );
            }) : null}
            {form.location ? (
              <Pressable onPress={() => set('lines', [...form.lines, emptyEntryLine()])} style={styles.addLine} accessibilityRole="button">
                <Ionicons name="add" size={16} color={theme.color.primary} />
                <Text style={styles.link}>Add line</Text>
              </Pressable>
            ) : null}
          </Section>

          <Section title="Totals">
            <KeyValue label="Units in" value={fmtQty(totals.inQty)} />
            <KeyValue label="Value in" value={fmtKES(totals.inValue)} />
            <KeyValue label="Units out" value={fmtQty(totals.outQty)} />
            <KeyValue label="Value out (avg cost)" value={fmtKES(totals.outValue)} last />
          </Section>
          <Text style={styles.foot}>Stock going out is valued at the product&apos;s average cost. A blank unit cost on stock coming in uses the average cost too.</Text>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title="Post entry" icon="checkmark" flex loading={saving} disabled={!typeOk || !ready} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>

      <PickSheet visible={sheet?.kind === 'location'} title="Location" options={locs.rows.map(l => ({ key: l._id, label: l.name }))} value={form.location}
        emptyText={locs.loaded ? 'No locations set up.' : 'Loading…'}
        onPick={k => setForm(f => ({ ...f, location: k, lines: f.lines.map(l => ({ ...l, counted: '', ...(l.serials?.length ? { serials: [], qty: '' } : {}) })) }))} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet?.kind === 'product'} title="Product" options={productOptions} value={pickedLine?.product}
        emptyText={ready ? 'No stock-tracked products.' : 'Loading…'}
        onPick={k => { if (sheet?.kind === 'product') setLine(sheet.line, { product: k, counted: '', batch: '', expiryDate: '', serials: [], serialDir: 'in', ...(isSerialProduct(products.get(k)) ? { qty: '' } : {}) }); }} onClose={() => setSheet(null)} />
      {sheet?.kind === 'serials' && form.lines[sheet.line] ? (() => {
        const i = sheet.line;
        const l = form.lines[i];
        const dir = entrySerialDir(form.type, l);
        const loc = form.location;
        return (
          <SerialSheet
            mode={dir === 'out' ? 'pick' : 'enter'}
            title={products.get(l.product)?.name ?? 'Serial numbers'}
            subtitle={dir === 'out' ? `Units on the shelf at ${locName || 'this location'}` : 'Scan or type each unit coming in'}
            load={() => getSerialsInStock(l.product, loc)}
            value={l.serials ?? []}
            incoming={dir !== 'out'} product={l.product || undefined} kind={serialKindOf(products.get(l.product))}
            codes={{ barcode: products.get(l.product)?.barcode, sku: products.get(l.product)?.sku }}
            onClose={() => setSheet(null)}
            onDone={list => { setSerials(i, list, dir); setSheet(null); }}
          />
        );
      })() : null}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:       { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:         { paddingVertical: space.md, gap: space.md },
  help:         { fontSize: 12, lineHeight: 17, color: color.textMuted },
  link:         { fontSize: 12.5, fontWeight: '700', color: color.primary },
  empty:        { fontSize: 12.5, color: color.textMuted, paddingVertical: space.md },
  foot:         { fontSize: 11.5, lineHeight: 16, color: color.textMuted },
  line:         { paddingVertical: space.md, gap: space.sm },
  lineSep:      { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineHead:     { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  lineNo:       { width: 18, paddingTop: 13, fontSize: 12, fontWeight: '700', color: color.textFaint },
  remove:       { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  lineTotal:    { fontSize: 12, color: color.textMuted, textAlign: 'right' },
  lineTotalVal: { fontSize: 13, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  addLine:      { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});
