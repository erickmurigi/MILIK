import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, StatStrip, Notice, ActionBar, Button, IconButton, Segmented, TextField, FieldLabel,
  ListRow, RowSeparator, ErrorState, theme, tones,
  SheetFoot,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { refreshSettings, useSettingsOnFocus, useSettingsVersion } from '../../../../utils/settingsSync';
import { getPosPricing, listSerials, type PosPricing } from '../../../../services/inventoryLookups';
import { cleanDecimal, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  ITEM_TYPES, MANUAL_TYPES, MANUAL_TYPE_HELP, MOVEMENT_STYLE, batchText, fmtQty, invError, isLowStock, isSerialProduct, itemTypeOf, lotText,
  nameOf, perUnit, productToForm, stockEntryBody, toNum, vatText,
  type InvBatch, type ManualType, type Product, type SerialUnit, type StockMovement,
} from '../../../../utils/inventory';
import { milikAlert } from '../../../../components/milik/dialog';

const TYPE_LABEL: Record<ManualType, string> = { adjustment: 'Adjustment', writeoff: 'Write-off' };

export default function ProductDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApprovals();
  const [pricing, setPricing] = useState<PosPricing>({ defaultMarkupPercent: 0, pricesIncludeVat: false });
  const [batches, setBatches] = useState<InvBatch[]>([]);
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  const [units, setUnits] = useState<{ rows: SerialUnit[]; total: number } | null>(null);

  const [product,    setProduct]    = useState<Product | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);

  // stock adjustment form
  const [adjOpen,   setAdjOpen]   = useState(false);
  const [locId,     setLocId]     = useState('');
  const [type,      setType]      = useState<ManualType>('adjustment');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [qtyText,   setQtyText]   = useState('');
  const [reason,    setReason]    = useState('');
  const [saving,    setSaving]    = useState(false);
  const savingRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get(`/inventory/products/${id}`, { params: { withStock: 'true' } });
      if (rid !== reqRef.current) return;
      const p: Product | null = data?.data ?? null;
      setProduct(p);
      setError(p ? null : 'Product not found.');
      // the rest fills in after: batches on hand and the latest movements (stock card, with the balance after each)
      if (p?.trackBatches) {
        api.get('/inventory/stock-movements/batches', { params: { product: id } })
          .then(r => { if (rid === reqRef.current) setBatches(Array.isArray(r.data?.data) ? r.data.data : []); }).catch(() => {});
      } else setBatches([]);
      // serial-tracked: the units on the shelf now (one page; the Serial numbers screen has the rest)
      if (isSerialProduct(p)) {
        listSerials({ product: String(id), status: 'in_stock', limit: 30 })
          .then(r => { if (rid === reqRef.current) setUnits({ rows: r.rows, total: r.total }); }).catch(() => { if (rid === reqRef.current) setUnits({ rows: [], total: 0 }); });
      } else setUnits(null);
      if (p && p.trackStock !== false) {
        api.get('/inventory/stock-movements', { params: { product: id, page: 1, limit: 8 } })
          .then(r => { if (rid === reqRef.current) setMoves(Array.isArray(r.data?.data) ? r.data.data : []); }).catch(() => { if (rid === reqRef.current) setMoves([]); });
      } else setMoves([]);
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(invError(e, 'Could not load this product.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);
  const posVer = useSettingsVersion('inventoryPos');
  useSettingsOnFocus('inventoryPos');
  useEffect(() => { getPosPricing().then(setPricing).catch(() => {}); }, [posVer]);
  // back from the edit screen: show the saved product
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  if (loading) return <MilikLoader fullscreen />;
  if (!product) return <Screen><ErrorState message={error ?? 'Product not found.'} onRetry={() => load('initial')} /></Screen>;

  const locations = product.stockByLocation ?? [];
  const totalStock = Number(product.stockBalance ?? 0);
  const low = isLowStock(product);
  const cat = nameOf(product.category);
  const uom = product.unitOfMeasure || 'pcs';
  const u = perUnit(productToForm(product), pricing.pricesIncludeVat);
  const canEdit = can('inv-products', 'update', 'inventory');
  const supplier = nameOf(product.preferredSupplier);

  const selectedLoc = locations.find(l => l.location === locId);
  const balance = selectedLoc?.balance ?? 0;
  const qty = toNum(qtyText);
  const delta = type === 'writeoff' || direction === 'out' ? -qty : qty;
  const newBalance = Math.round((balance + delta) * 1000) / 1000;

  // The server needs inv-stock.adjust for adjustments and the separate inv-stock.writeoff right for write-offs.
  const allowedTypes = MANUAL_TYPES.filter(t => can('inv-stock', t === 'writeoff' ? 'writeoff' : 'adjust', 'inventory'));
  const canOpenAdjust = !!product.trackStock && product.active !== false && locations.length > 0 && allowedTypes.length > 0;

  const serial = isSerialProduct(product);
  const openAdjust = () => {
    // serial units are named one by one: the full stock entry screen asks for them
    if (serial) {
      router.push({ pathname: '/inventory/stock-entries/new', params: { type: allowedTypes[0] ?? 'adjustment', product: product._id, location: locations[0]?.location ?? '' } } as any);
      return;
    }
    setLocId(locations[0]?.location ?? '');
    setType(allowedTypes[0] ?? 'adjustment'); setDirection('in'); setQtyText(''); setReason('');
    setAdjOpen(true);
  };

  const submit = async () => {
    if (savingRef.current) return;
    if (!selectedLoc) { milikAlert('Location needed', 'Pick the location whose stock you are changing.'); return; }
    if (!(qty > 0)) { milikAlert('Quantity needed', 'Enter a quantity greater than zero.'); return; }
    if (!reason.trim()) { milikAlert('Reason needed', 'A reason is required for the audit trail (count date, cause of loss...).'); return; }
    if (newBalance < 0) {
      milikAlert('Not enough stock', `${selectedLoc.locationName} has only ${fmtQty(balance)} ${uom}.`);
      return;
    }
    const what = delta > 0 ? `add ${fmtQty(qty)}` : `remove ${fmtQty(qty)}`;
    milikAlert(
      `Confirm ${TYPE_LABEL[type].toLowerCase()}`,
      `${product.name}: ${what} ${uom} at ${selectedLoc.locationName}.\nBalance ${fmtQty(balance)} → ${fmtQty(newBalance)}.\nThis changes stock and the ledger and cannot be undone (only offset by another entry).`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post',
          style: type === 'writeoff' ? 'destructive' : 'default',
          onPress: async () => {
            if (savingRef.current) return;
            savingRef.current = true; setSaving(true);
            try {
              await api.post('/inventory/stock-movements', stockEntryBody({
                location: selectedLoc.location, product: product._id, type, direction, qty, notes: reason,
              }));
              setAdjOpen(false);
              await load('silent');
            } catch (e) {
              milikAlert('Not saved', invError(e, 'The stock entry was not saved.'));
            } finally { savingRef.current = false; setSaving(false); }
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { refreshSettings(['inventoryPos'], { force: true }); load('refresh'); }} tintColor={theme.color.primary} />}
      >
        <SummaryHeader
          overline={[product.brand, product.sku ? `SKU ${product.sku}` : null].filter(Boolean).join(' · ') || undefined}
          title={product.name}
          subtitle={[cat, product.barcode ? `Barcode ${product.barcode}` : null].filter(Boolean).join(' · ') || undefined}
          status={product.active === false ? 'Inactive' : low ? (totalStock <= 0 ? 'Out of stock' : 'Low stock') : product.sellOnPos === false ? 'Not at till' : 'Active'}
          statusTone={product.active === false ? 'neutral' : low ? (totalStock <= 0 ? 'danger' : 'warning') : product.sellOnPos === false ? 'neutral' : 'success'}
          amount={fmtKES(product.sellingPrice)}
          amountCaption={pricing.pricesIncludeVat ? 'selling price incl. VAT' : 'selling price excl. VAT'}
        />

        {low ? (
          <Notice
            tone={totalStock <= 0 ? 'danger' : 'warning'}
            text={`${totalStock <= 0 ? 'Out of stock' : `Only ${fmtQty(totalStock)} ${uom} left`} (reorder level ${fmtQty(product.reorderLevel)})`}
          />
        ) : null}

        <Section title="Per unit" padded={false}>
          <StatStrip items={[
            { label: 'Profit', value: fmtKES(u.profit), tone: (u.profit < 0 ? 'danger' : 'success') as Tone },
            { label: 'Margin', value: u.margin === null ? '—' : `${u.margin.toFixed(1)}%` },
            { label: 'Markup', value: Number(product.costPrice) > 0 ? `${(((Number(product.sellingPrice) - Number(product.costPrice)) / Number(product.costPrice)) * 100).toFixed(1)}%` : '—' },
          ]} />
          <View style={styles.pad}>
            <KeyValue label={pricing.pricesIncludeVat ? 'Customer pays (incl. VAT)' : 'Selling price (excl. VAT)'} value={fmtKES(u.price)} strong />
            {u.vatPct > 0 ? <KeyValue label={`VAT ${u.vatPct}%`} value={fmtKES(u.vat)} /> : null}
            {!pricing.pricesIncludeVat && u.vatPct > 0 ? <KeyValue label="Customer pays" value={fmtKES(u.gross)} /> : null}
            <KeyValue label="Average cost" value={fmtKES(u.cost)} />
            <KeyValue label="Lowest price" value={Number(product.minPrice) > 0 ? fmtKES(product.minPrice) : 'No limit'} last />
          </View>
        </Section>

        {product.trackStock ? (
          <Section
            title="Stock by branch"
            right={<Text style={[styles.total, low && { color: tones.warning.fg }]}>{fmtQty(totalStock)} {uom}</Text>}
          >
            {locations.length === 0 ? (
              <Text style={styles.muted}>No active locations set up.</Text>
            ) : locations.map((loc) => (
              <KeyValue
                key={loc.location}
                label={loc.locationName}
                value={`${fmtQty(loc.balance)} ${uom}`}
                tone={loc.balance < 0 ? 'danger' : undefined}
              />
            ))}
            <KeyValue label="Stock value" value={fmtKES(Math.max(totalStock, 0) * Number(product.costPrice || 0))} strong last />
          </Section>
        ) : null}

        {units ? (
          <Section title="Units in stock" padded={false}
            right={<Pressable hitSlop={8} onPress={() => router.push({ pathname: '/inventory/serials', params: { product: product._id, name: product.name } } as any)}><Text style={styles.link}>All</Text></Pressable>}>
            {units.rows.length === 0 ? <Text style={[styles.muted, styles.pad]}>No units on the shelf.</Text> : units.rows.map((u2, i) => (
              <View key={u2._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow title={u2.serial} subtitle={[nameOf(u2.location), u2.lastRef].filter(Boolean).join(' · ')}
                  onPress={() => router.push({ pathname: '/inventory/serials/[serial]', params: { serial: u2.serial } } as any)} />
              </View>
            ))}
            {units.total > units.rows.length ? <Text style={[styles.muted, styles.pad]}>+{units.total - units.rows.length} more</Text> : null}
          </Section>
        ) : null}

        {batches.length > 0 ? (
          <Section title="Batches on hand" right={<Text style={styles.total}>{batches.length}</Text>}>
            {batches.slice(0, 12).map((b, i) => (
              <KeyValue key={b._id || `${b.batchNumber}-${i}`} label={nameOf(b.location) || '—'} value={lotText(b)}
                tone={b.daysLeft !== null && b.daysLeft !== undefined && b.daysLeft < 0 ? 'danger' : undefined} last={i === Math.min(batches.length, 12) - 1} />
            ))}
            {batches.length > 12 ? <Text style={styles.muted}>+{batches.length - 12} more</Text> : null}
          </Section>
        ) : null}

        <Section title="Product details">
          <KeyValue label="Category" value={cat || 'None'} />
          <KeyValue label="Unit of measure" value={uom} />
          <KeyValue label="VAT" value={vatText(product)} />
          <KeyValue label="Sell at the till" value={product.sellOnPos === false ? 'No' : 'Yes'} />
          <KeyValue label="Discounts" value={product.allowDiscount === false ? 'Need a manager' : 'Allowed'} />
          <KeyValue label="Preferred supplier" value={supplier ? `${supplier}${product.supplierCode ? ` · ${product.supplierCode}` : ''}` : 'None'} />
          <KeyValue label="Item type" value={ITEM_TYPES.find(t => t.key === itemTypeOf(product))?.label ?? 'Stock item'} />
          <KeyValue label="Reorder" value={product.trackStock !== false ? `At ${fmtQty(product.reorderLevel)}${Number(product.reorderQty) > 0 ? `, order ${fmtQty(product.reorderQty)}` : ''}` : 'Not counted'} last={!product.description} />
          {product.description ? <Text style={styles.note}><Text style={styles.noteLabel}>Description  </Text>{product.description}</Text> : null}
        </Section>

        {product.trackStock ? (
          <Section title="Latest stock movements" padded={false}
            right={<Pressable hitSlop={8} onPress={() => router.push({ pathname: '/inventory/stock-movements', params: { product: product._id, name: product.name } } as any)}><Text style={styles.link}>All</Text></Pressable>}>
            {moves === null ? <Text style={[styles.muted, styles.pad]}>…</Text>
              : moves.length === 0 ? <Text style={[styles.muted, styles.pad]}>No stock movements for this product yet.</Text>
                : moves.map((m, i) => {
                  const tc = MOVEMENT_STYLE[m.type] ?? MOVEMENT_STYLE.adjustment;
                  const q = Number(m.qty) || 0;
                  return (
                    <View key={m._id}>
                      {i > 0 ? <RowSeparator /> : null}
                      <ListRow
                        title={tc.label}
                        subtitle={[fmtDateTime(m.createdAt), nameOf(m.location), m.reference, batchText(m)].filter(Boolean).join(' · ')}
                        amount={`${q > 0 ? '+' : '−'}${fmtQty(Math.abs(q))}`}
                        amountTone={q > 0 ? 'success' : 'danger'}
                        meta={m.balanceAfter !== undefined ? `Balance ${fmtQty(m.balanceAfter)} ${uom}` : null}
                      />
                    </View>
                  );
                })}
          </Section>
        ) : null}
      </ScrollView>

      {canOpenAdjust || canEdit ? (
        <ActionBar>
          {canEdit ? <Button title="Edit" icon="create-outline" variant="outline" flex onPress={() => router.push({ pathname: '/inventory/products/form', params: { id: product._id } } as any)} /> : null}
          {canOpenAdjust ? <Button title="Adjust stock" icon="swap-vertical-outline" flex onPress={openAdjust} /> : null}
        </ActionBar>
      ) : null}

      {/* Stock adjustment */}
      <Modal visible={adjOpen} animationType="slide" transparent onRequestClose={() => !saving && setAdjOpen(false)} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={styles.backdrop} onPress={() => !saving && setAdjOpen(false)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <View style={styles.grip} />
            <View style={styles.sheetHead}>
              <Text style={[theme.type.title, { flex: 1 }]}>Adjust stock</Text>
              <IconButton icon="close" label="Close" onPress={() => !saving && setAdjOpen(false)} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              <View style={styles.group}>
                <FieldLabel label="Location" required />
                <View style={styles.chipWrap}>
                  {locations.map(l => (
                    <Chip key={l.location} label={`${l.locationName} · ${fmtQty(l.balance)}`} active={locId === l.location} onPress={() => setLocId(l.location)} />
                  ))}
                </View>
              </View>

              <View style={styles.group}>
                <FieldLabel label="Type" required />
                <View style={styles.chipWrap}>
                  {allowedTypes.map(t => <Chip key={t} label={TYPE_LABEL[t]} active={type === t} onPress={() => setType(t)} />)}
                </View>
                <Text style={styles.help}>{MANUAL_TYPE_HELP[type]}</Text>
              </View>

              {type === 'adjustment' ? (
                <Segmented
                  items={[{ key: 'in', label: 'Add stock' }, { key: 'out', label: 'Remove stock' }] as const}
                  value={direction}
                  onChange={setDirection}
                />
              ) : null}

              <TextField
                label={`Quantity (${uom})`}
                required
                value={qtyText}
                onChangeText={t => setQtyText(cleanDecimal(t))}
                placeholder="0"
                keyboardType="decimal-pad"
                hint={qty > 0 && selectedLoc ? `Balance ${fmtQty(balance)} → ${fmtQty(newBalance)} ${uom}` : undefined}
                error={qty > 0 && selectedLoc && newBalance < 0 ? `Only ${fmtQty(balance)} ${uom} at this location.` : undefined}
              />

              <TextField
                label="Reason"
                required
                value={reason}
                onChangeText={setReason}
                placeholder="e.g. Stock count 25 Sep: 3 short, damaged in transit"
                multiline
                maxLength={300}
              />

              <View style={styles.sheetActions}>
                <Button title="Back" variant="outline" flex disabled={saving} onPress={() => setAdjOpen(false)} />
                <Button
                  title="Review and post"
                  variant={type === 'writeoff' ? 'danger' : 'primary'}
                  flex
                  loading={saving}
                  disabled={!(qty > 0) || !reason.trim()}
                  onPress={submit}
                />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  pad:       { paddingHorizontal: space.lg },
  link:      { fontSize: 12, fontWeight: '700', color: color.primary },
  note:      { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  noteLabel: { fontSize: 13, color: color.textMuted },
  muted:     { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  total:     { fontSize: 12.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '92%' },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetHead:    { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm },
  sheetBody:    { paddingHorizontal: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  sheetActions: { flexDirection: 'row', gap: space.sm },
  group:        { gap: space.sm },
  help:         { fontSize: 12.5, lineHeight: 18, color: color.textMuted },

  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
