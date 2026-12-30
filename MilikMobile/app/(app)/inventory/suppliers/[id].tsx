// One supplier: what we owe them (their payables account), open orders, last order, contact, terms and where to pay them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, StatStrip, ListRow, RowSeparator, ActionBar, Button, ErrorState, theme,
} from '../../../../components/milik';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { refreshInvChoices } from '../../../../services/inventoryLookups';
import { fmtDate, fmtKES, fmtMoney } from '../../../../utils/pmsFormat';
import {
  PO_STATUS, invError, nameOf, payToText, termsText, type PurchaseOrder, type Supplier, type SupplierSummary,
} from '../../../../utils/inventory';

const real = (v?: string) => (v && v.trim() && v.trim() !== '-' ? v.trim() : '');

export default function SupplierDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApprovals();
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [summary, setSummary] = useState<SupplierSummary | null>(null);
  const [orders, setOrders] = useState<PurchaseOrder[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    // their latest orders fill in on their own
    api.get('/inventory/purchase-orders', { params: { supplier: id, limit: 5 } })
      .then(r => { if (rid === reqRef.current) setOrders(Array.isArray(r.data?.data) ? r.data.data : []); })
      .catch(() => { if (rid === reqRef.current) setOrders([]); });
    try {
      const { data } = await api.get(`/inventory/suppliers/${id}`);
      if (rid !== reqRef.current) return;
      setSupplier(data?.data ?? null);
      setSummary(data?.summary ?? null);
      setError(data?.data ? null : 'Supplier not found.');
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(invError(e, 'Could not load the supplier.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  if (loading) return <MilikLoader fullscreen />;
  if (!supplier) return <Screen><ErrorState message={error ?? 'Supplier not found.'} onRetry={() => load('initial')} /></Screen>;

  const canManage = can('inv-suppliers', 'manage', 'inventory');
  const canOrder = can('inv-purchase-orders', 'create', 'inventory') && supplier.active !== false;
  const phone = real(supplier.phone);
  const email = real(supplier.email);
  const bank = supplier.bankDetails ?? {};

  const toggleActive = () => {
    const activate = supplier.active === false;
    milikAlert(activate ? 'Activate supplier' : 'Deactivate supplier',
      activate ? `Make ${supplier.name} available for new orders again?` : `${supplier.name} will no longer be offered on new orders. Their history stays.`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: activate ? 'Activate' : 'Deactivate', style: activate ? 'default' : 'destructive',
          onPress: async () => {
            setActing(true);
            try {
              await api.put(`/inventory/suppliers/${supplier._id}`, { active: activate });
              refreshInvChoices('suppliers');
              await load('silent');
            } catch (e) { milikAlert('Not done', invError(e, 'Could not update the supplier')); } finally { setActing(false); }
          },
        },
      ]);
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}>
        <SummaryHeader
          overline={supplier.kraPin ? `KRA PIN ${supplier.kraPin}` : undefined}
          title={supplier.name}
          subtitle={[supplier.contactName, supplier.city].filter(Boolean).join(' · ') || undefined}
          status={supplier.active === false ? 'Inactive' : 'Active'}
          statusTone={supplier.active === false ? 'neutral' : 'success'}
          amount={summary ? fmtKES(summary.owed) : undefined}
          amountCaption="we owe them"
          meta={[
            { icon: 'call-outline', text: phone || null },
            { icon: 'mail-outline', text: email || null },
          ]}
        />

        {summary ? (
          <Section title="Account" padded={false}>
            <StatStrip items={[
              { label: 'Owed', value: fmtMoney(summary.owed), tone: summary.owed > 0 ? 'warning' : undefined },
              { label: 'Open orders', value: String(summary.openOrders) },
              { label: 'Last order', value: summary.lastOrder ? fmtDate(summary.lastOrder.orderDate) : '—' },
            ]} />
            <View style={styles.pad}>
              <KeyValue label="Last order" value={summary.lastOrder ? `${summary.lastOrder.poNumber} · ${fmtDate(summary.lastOrder.orderDate)}` : 'None yet'} />
              <KeyValue label="Payables account" value={summary.accountCode || '—'} last />
            </View>
          </Section>
        ) : null}

        <Section title="Contact">
          <KeyValue label="Contact person" value={supplier.contactName || '—'} />
          <KeyValue label="Phone" value={phone || '—'} onPress={phone ? () => Linking.openURL(`tel:${phone.replace(/\s+/g, '')}`) : undefined} />
          <KeyValue label="Email" value={email || '—'} onPress={email ? () => Linking.openURL(`mailto:${email}`) : undefined} />
          <KeyValue label="Address" value={[supplier.address, supplier.city].filter(Boolean).join(', ') || '—'} last />
        </Section>

        <Section title="Terms">
          <KeyValue label="Credit" value={termsText(supplier.paymentTermsDays)} />
          <KeyValue label="Delivers in" value={Number(supplier.leadTimeDays) > 0 ? `${supplier.leadTimeDays} days` : '—'} last />
        </Section>

        <Section title="Where to pay them">
          <KeyValue label="Pay to" value={payToText(bank) || 'Not set'} />
          {bank.bankName ? <KeyValue label="Branch" value={bank.branchName || '—'} /> : null}
          {bank.bankName ? <KeyValue label="Account name" value={bank.accountName || '—'} /> : null}
          <KeyValue label="M-Pesa number" value={bank.mobileNumber || '—'} last />
        </Section>

        {supplier.notes ? (
          <Section title="Notes"><Text style={styles.note}>{supplier.notes}</Text></Section>
        ) : null}

        <Section title="Latest orders" padded={false}>
          {orders === null ? <Text style={[styles.muted, styles.pad]}>…</Text>
            : orders.length === 0 ? <Text style={[styles.muted, styles.pad]}>No orders yet.</Text>
              : orders.map((o, i) => {
                const sc = PO_STATUS[o.status] ?? PO_STATUS.draft;
                return (
                  <View key={o._id}>
                    {i > 0 ? <RowSeparator /> : null}
                    <ListRow overline={o.poNumber} title={fmtDate(o.orderDate)} subtitle={nameOf(o.location) ? `to ${nameOf(o.location)}` : null}
                      amount={fmtKES(o.totalAmount)} status={o.status} statusLabel={sc.label} statusTone={sc.tone}
                      onPress={() => router.push(`/inventory/purchase-orders/${o._id}` as any)} />
                  </View>
                );
              })}
        </Section>
      </ScrollView>

      <ActionBar note={!canManage && !canOrder ? "You don't have the right to change suppliers or raise orders." : undefined}>
        {canManage ? <Button title={supplier.active === false ? 'Activate' : 'Deactivate'} variant="outline" flex disabled={acting} onPress={toggleActive} /> : null}
        {canManage ? <Button title="Edit" icon="create-outline" variant="outline" flex disabled={acting} onPress={() => router.push({ pathname: '/inventory/suppliers/form', params: { id: supplier._id } } as any)} /> : null}
        {canOrder ? <Button title="New order" icon="add" flex disabled={acting} onPress={() => router.push({ pathname: '/inventory/purchase-orders/form', params: { supplier: supplier._id } } as any)} /> : null}
      </ActionBar>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  pad:    { paddingHorizontal: space.lg },
  muted:  { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  note:   { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md },
});
