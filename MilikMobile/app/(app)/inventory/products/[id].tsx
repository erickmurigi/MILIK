import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, StatStrip, Notice, ActionBar, Button, IconButton, Segmented, TextField, FieldLabel,
  ErrorState, theme, tones,
  SheetFoot,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import {
  MANUAL_TYPES, MANUAL_TYPE_HELP, fmtQty, invError, isLowStock, marginPct, nameOf, priceInclVat,
  stockEntryBody, toNum, type ManualType, type Product,
} from '../../../../utils/inventory';
import { milikAlert } from '../../../../components/milik/dialog';

const TYPE_LABEL: Record<ManualType, string> = { adjustment: 'Adjustment', writeoff: 'Write-off' };

export default function ProductDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useApprovals();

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
      setProduct(data?.data ?? null);
      setError(data?.data ? null : 'Product not found.');
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(invError(e, 'Could not load this product.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  if (loading) return <MilikLoader fullscreen />;
  if (!product) return <Screen><ErrorState message={error ?? 'Product not found.'} onRetry={() => load('initial')} /></Screen>;

  const locations = product.stockByLocation ?? [];
  const totalStock = Number(product.stockBalance ?? 0);
  const low = isLowStock(product);
  const margin = marginPct(product);
  const cat = nameOf(product.category);
  const uom = product.unitOfMeasure || 'pcs';
  const vat = Number(product.vatRate || 0);

  const selectedLoc = locations.find(l => l.location === locId);
  const balance = selectedLoc?.balance ?? 0;
  const qty = toNum(qtyText);
  const delta = type === 'writeoff' || direction === 'out' ? -qty : qty;
  const newBalance = Math.round((balance + delta) * 1000) / 1000;

  // The server needs inv-stock.adjust for adjustments and the separate inv-stock.writeoff right for write-offs.
  const allowedTypes = MANUAL_TYPES.filter(t => can('inv-stock', t === 'writeoff' ? 'writeoff' : 'adjust', 'inventory'));
  const canOpenAdjust = !!product.trackStock && product.active !== false && locations.length > 0 && allowedTypes.length > 0;

  const openAdjust = () => {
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        <SummaryHeader
          overline={product.sku ? `SKU ${product.sku}` : undefined}
          title={product.name}
          subtitle={[cat, product.barcode ? `Barcode ${product.barcode}` : null].filter(Boolean).join(' · ') || undefined}
          status={product.active === false ? 'Inactive' : low ? (totalStock <= 0 ? 'Out of stock' : 'Low stock') : 'Active'}
          statusTone={product.active === false ? 'neutral' : low ? (totalStock <= 0 ? 'danger' : 'warning') : 'success'}
          amount={fmtKES(product.sellingPrice)}
          amountCaption="selling price"
        />

        {low ? (
          <Notice
            tone={totalStock <= 0 ? 'danger' : 'warning'}
            text={`${totalStock <= 0 ? 'Out of stock' : `Only ${fmtQty(totalStock)} ${uom} left`} (reorder level ${fmtQty(product.reorderLevel)})`}
          />
        ) : null}

        <Section title="Pricing">
          <View style={styles.body}>
            <StatStrip items={[
              { label: 'Selling', value: fmtKES(product.sellingPrice) },
              { label: 'Cost', value: fmtKES(product.costPrice) },
              ...(margin !== null ? [{ label: 'Margin', value: `${margin.toFixed(1)}%`, tone: (margin >= 0 ? 'success' : 'danger') as Tone }] : []),
            ]} />
          </View>
        </Section>

        <Section title="Product details">
          <KeyValue label="Category" value={cat} />
          <KeyValue label="Unit of measure" value={uom} />
          <KeyValue label="VAT" value={vat > 0 ? `${vat}%` : 'No VAT (0%)'} />
          {vat > 0 ? <KeyValue label="Price incl. VAT" value={fmtKES(priceInclVat(product))} /> : null}
          <KeyValue label="Stock tracking" value={product.trackStock ? `Tracked · reorder at ${fmtQty(product.reorderLevel)}` : 'Not tracked'} />
          <KeyValue label="Serialized" value={product.serialized ? 'Yes' : 'No'} last={!product.description} />
          {product.description ? <Text style={styles.note}><Text style={styles.noteLabel}>Description  </Text>{product.description}</Text> : null}
        </Section>

        {product.trackStock ? (
          <Section
            title="Stock on hand"
            right={<Text style={[styles.total, low && { color: tones.warning.fg }]}>{fmtQty(totalStock)} {uom}</Text>}
          >
            {locations.length === 0 ? (
              <Text style={styles.muted}>No active locations set up.</Text>
            ) : locations.map((loc, i) => (
              <KeyValue
                key={loc.location}
                label={loc.locationName}
                value={`${fmtQty(loc.balance)} ${uom}`}
                tone={loc.balance <= 0 ? 'danger' : undefined}
                last={i === locations.length - 1}
              />
            ))}
          </Section>
        ) : null}
      </ScrollView>

      {canOpenAdjust ? (
        <ActionBar>
          <Button title="Adjust stock" icon="create-outline" flex onPress={openAdjust} />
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
  body:      { paddingVertical: space.md },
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
