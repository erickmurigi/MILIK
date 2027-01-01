// New / edit product: the web's InvProductForm. Details, price and tax (markup ⇄ price), till rules (lowest price,
// discounts, sold at the till), buying (preferred supplier, their code, reorder level / quantity) and stock options.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, KeyValue, Notice, ErrorState, theme,
} from '../../../../components/milik';
import { PickSheet, SelectField, ToggleRow, ChoiceChips } from '../../../../components/milik/pickSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvCategories, getInvSuppliers, getPosPricing, refreshInvChoices, type PosPricing } from '../../../../services/inventoryLookups';
import { useSettingsOnFocus, useSettingsVersion } from '../../../../utils/settingsSync';
import { cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import {
  ITEM_TYPES, UOM_OPTIONS, VAT_OPTIONS, emptyProductForm, invError, markupOf, perUnit, priceFromMarkup, productBody, productFormError,
  SERIAL_KINDS, productToForm, stockModeText, type ItemType, type ProductForm, type SerialKind, type VatKey,
} from '../../../../utils/inventory';

type Sheet = 'category' | 'uom' | 'supplier' | null;
const CUSTOM = '__custom';

export default function ProductFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = !!id;
  const { can } = useApprovals();
  const allowed = can('inv-products', isEdit ? 'update' : 'create', 'inventory');

  const [form, setForm] = useState<ProductForm>(emptyProductForm);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [customUom, setCustomUom] = useState(false);
  // a new product's price follows the cost (default markup) until it is typed by hand
  const [priceTouched, setPriceTouched] = useState(isEdit);
  const [pricing, setPricing] = useState<PosPricing>({ defaultMarkupPercent: 0, pricesIncludeVat: false });
  const [title, setTitle] = useState('');
  // the type it was saved with: turning serial numbers on for stock already on hand is refused by the server
  const [savedType, setSavedType] = useState<ItemType | null>(null);

  const cats = useInvChoices(getInvCategories);
  const sups = useInvChoices(getInvSuppliers);
  // VAT inclusive/exclusive and the default markup follow POS settings changed on the web
  const posVer = useSettingsVersion('inventoryPos');
  useSettingsOnFocus('inventoryPos');
  useEffect(() => { getPosPricing().then(setPricing).catch(() => {}); }, [posVer]);

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    api.get(`/inventory/products/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        const p = data?.data;
        if (!p) { setLoadError('Product not found.'); return; }
        const f = productToForm(p);
        setForm(f);
        setTitle(p.name);
        setSavedType(f.itemType);
        setCustomUom(!(UOM_OPTIONS as readonly string[]).includes(f.unitOfMeasure));
      })
      .catch((e) => { if (alive) setLoadError(invError(e, 'Could not load the product.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isEdit]);

  const set = <K extends keyof ProductForm>(k: K, v: ProductForm[K]) => setForm(f => ({ ...f, [k]: v }));
  const defaultMarkup = pricing.defaultMarkupPercent;

  // price ⇄ markup: typing either one works the other out
  const setCost = (text: string) => {
    const value = cleanDecimal(text);
    setForm(f => {
      const next = { ...f, costPrice: value };
      if (!priceTouched && defaultMarkup > 0 && value !== '') {
        const suggested = Number(value) * (1 + defaultMarkup / 100);
        if (Number.isFinite(suggested)) next.sellingPrice = suggested.toFixed(2);
      }
      next.markup = markupOf(next.costPrice, next.sellingPrice);
      return next;
    });
  };
  const setPrice = (text: string) => {
    setPriceTouched(true);
    const value = cleanDecimal(text);
    setForm(f => ({ ...f, sellingPrice: value, markup: markupOf(f.costPrice, value) }));
  };
  const setMarkup = (text: string) => {
    setPriceTouched(true);
    const value = text.replace(/[^0-9.-]/g, '');
    setForm(f => ({ ...f, markup: value, sellingPrice: priceFromMarkup(f.costPrice, value) ?? f.sellingPrice }));
  };

  const u = perUnit(form, pricing.pricesIncludeVat);
  const cost = u.cost;
  const catOptions = useMemo(() => cats.rows.map(c => ({ key: c._id, label: c.name })), [cats.rows]);
  const supOptions = useMemo(() => sups.rows.map(s => ({ key: s._id, label: s.name, sub: s.phone || s.contactName || undefined })), [sups.rows]);
  const uomOptions = useMemo(() => [...UOM_OPTIONS.map(x => ({ key: x, label: x })), { key: CUSTOM, label: 'Other…' }], []);
  const catName = catOptions.find(o => o.key === form.category)?.label ?? '';
  const supName = supOptions.find(o => o.key === form.preferredSupplier)?.label ?? '';

  const save = async () => {
    if (saving || !allowed) return;
    const err = productFormError(form);
    if (err) { milikAlert('Check the form', err); return; }
    setSaving(true);
    try {
      const body = productBody(form);
      if (isEdit) await api.put(`/inventory/products/${id}`, body);
      else await api.post('/inventory/products', body);
      refreshInvChoices('products');
      router.back();
    } catch (e) {
      milikAlert('Not saved', invError(e, 'Could not save the product'));
      setSaving(false);
    }
  };

  const screenTitle = isEdit ? (title ? `Edit ${title}` : 'Edit product') : 'New product';
  if (loading) return <Screen><Stack.Screen options={{ title: screenTitle }} /><MilikLoader fullscreen /></Screen>;
  if (loadError) return <Screen><Stack.Screen options={{ title: screenTitle }} /><ErrorState message={loadError} /></Screen>;

  const vatPct = u.vatPct;
  return (
    <Screen>
      <Stack.Screen options={{ title: screenTitle }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!allowed ? <Notice tone="warning" text={`You don't have the right to ${isEdit ? 'change' : 'add'} products.`} /> : null}

          <Section title="Product">
            <View style={styles.body}>
              <TextField label="Product name" required value={form.name} onChangeText={t => set('name', t)} placeholder="e.g. Fresh Milk 500ml" maxLength={150} />
              <FieldRow>
                <TextField label="Brand" value={form.brand} onChangeText={t => set('brand', t)} placeholder="e.g. Brookside" />
                <SelectField label="Category" value={catName} placeholder="None" onPress={() => setSheet('category')} onClear={() => set('category', '')} />
              </FieldRow>
              <FieldRow>
                <TextField label="SKU / item code" value={form.sku} onChangeText={t => set('sku', t.toUpperCase())} placeholder="e.g. MLK-500" autoCapitalize="characters" />
                <TextField label="Barcode" value={form.barcode} onChangeText={t => set('barcode', t)} placeholder="Scan or type" />
              </FieldRow>
              <Text style={styles.help}>SKU is your own code; leave it blank if you don&apos;t use one.</Text>
              <FieldRow>
                <SelectField label="Unit of measure" required value={customUom ? 'Other…' : form.unitOfMeasure} onPress={() => setSheet('uom')} />
                {customUom ? (
                  <TextField label="Custom unit" required value={form.unitOfMeasure} onChangeText={t => set('unitOfMeasure', t)} placeholder="e.g. crate" />
                ) : <View style={{ flex: 1 }} />}
              </FieldRow>
              <View style={{ gap: 6 }}>
                <FieldLabel label="Item type" required />
                <ChoiceChips items={ITEM_TYPES.map(t => ({ key: t.key, label: t.label }))} value={form.itemType} onChange={(k: ItemType) => set('itemType', k)} />
                <Text style={styles.typeHelp}>{stockModeText(form)}</Text>
                {form.itemType === 'serial' ? (
                  <View style={{ gap: 6, marginTop: 4 }}>
                    <FieldLabel label="Unit number" />
                    <ChoiceChips items={SERIAL_KINDS.map(k => ({ key: k.key, label: k.label }))} value={form.serialKind} onChange={(k: SerialKind) => set('serialKind', k)} />
                    <Text style={styles.typeHelp}>{SERIAL_KINDS.find(k => k.key === form.serialKind)?.help ?? ''}</Text>
                  </View>
                ) : null}
                {isEdit && savedType && savedType !== 'serial' && form.itemType === 'serial' ? (
                  <Notice tone="warning" text="Only works with no stock on hand: adjust it to zero first, then enter the units again with their serials." />
                ) : null}
                {isEdit && savedType && savedType !== 'service' && form.itemType === 'service' ? (
                  <Notice tone="warning" text="A service is not counted: stock on hand stops showing and sales no longer reduce it." />
                ) : null}
              </View>
              <TextField label="Description" value={form.description} onChangeText={t => set('description', t)} placeholder="Size, colour, model… (searchable)" />
            </View>
          </Section>

          <Section title="Price and tax">
            <View style={styles.body}>
              <FieldRow>
                <TextField label="Cost price" prefix="KES" keyboardType="decimal-pad" value={form.costPrice} onChangeText={setCost} placeholder="0.00"
                  hint={isEdit ? 'Changing it with stock on hand revalues that stock.' : 'Average cost updates as you receive stock.'} />
                <TextField label="Markup %" keyboardType="numbers-and-punctuation" value={form.markup} onChangeText={setMarkup}
                  placeholder={cost > 0 ? 'e.g. 25' : 'Enter cost first'} editable={cost > 0} hint="Type a markup or a price." />
              </FieldRow>
              <TextField
                label={pricing.pricesIncludeVat ? 'Selling price (incl. VAT)' : 'Selling price (excl. VAT)'}
                required prefix="KES" keyboardType="decimal-pad" value={form.sellingPrice} onChangeText={setPrice} placeholder="0.00"
                hint={!priceTouched && defaultMarkup > 0 ? `Suggested from your ${defaultMarkup}% default markup.` : undefined}
              />
              <View style={{ gap: 6 }}>
                <FieldLabel label="VAT rate" />
                <ChoiceChips items={VAT_OPTIONS.map(o => ({ key: o.key, label: o.label }))} value={form.vatRate} onChange={(k: VatKey) => set('vatRate', k)} />
              </View>
            </View>
          </Section>

          <Section title="Per unit">
            <KeyValue label={pricing.pricesIncludeVat ? 'Customer pays (incl. VAT)' : 'Selling price (excl. VAT)'} value={fmtKES(u.price)} strong />
            {vatPct > 0 ? <KeyValue label={`VAT ${vatPct}%`} value={fmtKES(u.vat)} /> : null}
            {!pricing.pricesIncludeVat && vatPct > 0 ? <KeyValue label="Customer pays" value={fmtKES(u.gross)} /> : null}
            <KeyValue label="Cost" value={fmtKES(u.cost)} />
            <KeyValue label="Profit" value={fmtKES(u.profit)} strong tone={u.profit < 0 ? 'danger' : 'success'} />
            <KeyValue label="Margin" value={u.margin === null ? '—' : `${u.margin.toFixed(1)}%`} tone={u.margin !== null && u.margin < 0 ? 'danger' : undefined} />
            <KeyValue label="Markup" value={form.markup !== '' ? `${form.markup}%` : '—'} last />
            <Text style={styles.foot}>{pricing.pricesIncludeVat ? 'Your till prices include VAT.' : 'Your till adds VAT on top of the price.'} Change it in POS settings on the web.</Text>
          </Section>

          <Section title="At the till">
            <View style={styles.body}>
              <TextField label="Lowest price" prefix="KES" keyboardType="decimal-pad" value={form.minPrice} onChangeText={t => set('minPrice', cleanDecimal(t))} placeholder="No limit"
                hint={u.minBelowCost ? 'This is below cost.' : 'Selling below it needs a manager. Blank = no limit.'} />
              <View>
                <ToggleRow label="Sell at the till" hint="Turn off for raw materials and items you only use internally." value={form.sellOnPos} onChange={v => set('sellOnPos', v)} />
                <ToggleRow label="Allow discounts" hint="Off: any discount on this item needs a manager." value={form.allowDiscount} onChange={v => set('allowDiscount', v)} last />
              </View>
            </View>
          </Section>

          <Section title="Buying">
            <View style={styles.body}>
              <SelectField label="Preferred supplier" value={supName} placeholder="None" hint="Low Stock orders it from them." onPress={() => setSheet('supplier')} onClear={() => set('preferredSupplier', '')} />
              <TextField label="Supplier's item code" value={form.supplierCode} onChangeText={t => set('supplierCode', t)} placeholder="Their code for it" hint="Shown on purchase orders." />
              {form.itemType !== 'service' ? (
                <FieldRow>
                  <TextField label="Reorder level" keyboardType="number-pad" value={form.reorderLevel} onChangeText={t => set('reorderLevel', cleanDecimal(t))} hint="Shows in Low Stock at or below this." />
                  <TextField label="Reorder quantity" keyboardType="number-pad" value={form.reorderQty} onChangeText={t => set('reorderQty', cleanDecimal(t))} hint="How many to order. 0 = Low Stock suggests." />
                </FieldRow>
              ) : null}
            </View>
          </Section>

          {!isEdit && form.itemType !== 'service' ? (
            <Notice text={form.itemType === 'serial'
              ? 'Opening stock is entered under Stock entry → Opening stock with each unit\'s serial, or received on a purchase order.'
              : 'Opening stock is entered under Stock entry → Opening stock, or received on a purchase order. Cost then becomes the average of what you paid.'} />
          ) : null}
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={isEdit ? 'Save changes' : 'Save product'} icon="checkmark" flex loading={saving} disabled={!allowed} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>

      <PickSheet visible={sheet === 'category'} title="Category" options={catOptions} value={form.category} noneLabel="None"
        emptyText={cats.loaded ? 'No categories set up. Add them on the web.' : 'Loading…'}
        onPick={k => set('category', k)} onClose={() => setSheet(null)} />
      <PickSheet visible={sheet === 'uom'} title="Unit of measure" options={uomOptions} value={customUom ? CUSTOM : form.unitOfMeasure}
        onPick={k => { if (k === CUSTOM) { setCustomUom(true); if ((UOM_OPTIONS as readonly string[]).includes(form.unitOfMeasure)) set('unitOfMeasure', ''); } else { setCustomUom(false); set('unitOfMeasure', k || 'pcs'); } }}
        onClose={() => setSheet(null)} />
      <PickSheet visible={sheet === 'supplier'} title="Preferred supplier" options={supOptions} value={form.preferredSupplier} noneLabel="None"
        emptyText={sups.loaded ? 'No suppliers yet.' : 'Loading…'}
        onPick={k => set('preferredSupplier', k)} onClose={() => setSheet(null)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },
  help:   { fontSize: 11.5, color: color.textMuted, marginTop: -space.sm },
  typeHelp: { fontSize: 11.5, lineHeight: 16, color: color.textMuted },
  foot:   { fontSize: 11.5, lineHeight: 16, color: color.textMuted, paddingVertical: space.sm },
});
