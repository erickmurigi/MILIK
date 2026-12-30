// One till return: the items (and whether each went back on the shelf), the refund by payment method, who did and
// approved it, and the reason.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ErrorState, theme } from '../../../../components/milik';
import { fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import { fmtQty, invError, nameOf, payLabel, serialsText, userName, type PosReturn } from '../../../../utils/inventory';

export default function ReturnScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [r, setR] = useState<PosReturn | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    try {
      const { data } = await api.get(`/pos/returns/${id}`);
      setR(data?.data ?? null);
      setError(data?.data ? null : 'Return not found.');
    } catch (e) {
      setError(invError(e, 'Could not load the return.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (loading) return <MilikLoader fullscreen />;
  if (!r) return <Screen><ErrorState message={error ?? 'Return not found.'} onRetry={() => load()} /></Screen>;

  const lines = r.lines ?? [];
  const refunds = (r.refunds ?? []).filter(x => Number(x.amount) > 0);
  const customer = [r.customerName, r.customerPhone].filter(Boolean).join(' · ');
  return (
    <Screen>
      <Stack.Screen options={{ title: r.returnNumber || 'Return' }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={theme.color.primary} />}>
        <SummaryHeader
          overline={r.returnNumber}
          title={r.receiptNumber ? `Receipt ${r.receiptNumber}` : 'Till return'}
          subtitle={customer || nameOf(r.location) || undefined}
          amount={fmtKES(r.totalRefund)}
          amountCaption="refunded"
          meta={[
            { icon: 'calendar-outline', text: fmtDateTime(r.createdAt) },
            { icon: 'storefront-outline', text: nameOf(r.location) || null },
            { icon: 'time-outline', text: r.session?.sessionNumber ? `Shift ${r.session.sessionNumber}` : null },
          ]}
        />
        <Section title="Items returned" padded={false}>
          {lines.map((l, i) => (
            <View key={l._id ?? i}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow
                title={l.productName || 'Item'}
                subtitle={`${fmtQty(l.qty)} × ${l.sku ? `${l.sku} · ` : ''}VAT ${fmtKES(l.vatAmount ?? 0)}`}
                meta={[(l.batches ?? []).map(b => `Batch ${b.batchNumber} ×${fmtQty(b.qty)}`).join(', '), serialsText(l.serials)].filter(Boolean).join(' · ') || null}
                amount={fmtKES(l.lineTotal ?? 0)}
                status={l.restock ? 'restocked' : 'not_restocked'}
                statusLabel={l.restock ? 'Back to stock' : 'Not restocked'}
                statusTone={l.restock ? 'success' : 'neutral'}
              />
            </View>
          ))}
        </Section>
        <Section title="Refund">
          {refunds.map(x => <KeyValue key={`${x.method}-${x.ref ?? ''}`} label={`${payLabel(x.method)}${x.ref ? ` · ${x.ref}` : ''}`} value={fmtKES(x.amount)} />)}
          <KeyValue label="Before VAT" value={fmtKES(r.totalNet ?? 0)} />
          <KeyValue label="VAT reversed" value={fmtKES(r.totalVat ?? 0)} />
          <KeyValue label="Total refunded" value={fmtKES(r.totalRefund)} strong last />
        </Section>
        <Section title="Details">
          <KeyValue label="Reason" value={r.reason || '—'} />
          <KeyValue label="Done by" value={userName(r.createdBy) || '—'} />
          <KeyValue label="Approved by" value={userName(r.approvedBy) || '—'} last />
        </Section>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
});
