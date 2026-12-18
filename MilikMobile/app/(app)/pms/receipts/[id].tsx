import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, Notice, ErrorState, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { fmtMoney, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { INVOICE_CATEGORY_LABEL, PAYMENT_METHOD_LABEL } from '../../../../utils/pmsBilling';
import { sharePdf, printPdf } from '../../../../utils/pdfActions';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

type Allocation = {
  invoiceNumber?:   string;
  category?:        string;
  appliedAmount:    number;
  description?:     string;
  isPrepayment?:    boolean;
  prepaymentLabel?: string | null;
};

type Receipt = {
  _id:              string;
  receiptNumber?:   string;
  referenceNumber?: string;
  paymentDate?:     string;
  amount:           number;
  paymentType?:     string;
  paymentMethod?:   string;
  isConfirmed?:     boolean;
  isReversed?:      boolean;
  isCancelled?:     boolean;
  postingStatus?:   string;
  postingError?:    string | null;
  reversalReason?:  string;
  description?:     string;
  paidDirectToLandlord?: boolean;
  tenant?:          { _id?: string; name?: string; phone?: string } | null;
  unit?:            { unitNumber?: string; property?: { propertyName?: string; name?: string } | null } | null;
  allocationSummary?: {
    rent?: number; deposit?: number; utility?: number; latePenalty?: number;
    debitNote?: number; other?: number; unapplied?: number;
  };
  allocations?:     Allocation[];
  cashbook?:        string;
  confirmedAt?:     string;
};

const TYPE_LABEL: Record<string, string> = {
  rent: 'Rent', deposit: 'Deposit', utility: 'Utility', late_fee: 'Late Penalty', other: 'Other',
};

export default function ReceiptDetailScreen() {
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [receipt,    setReceipt]    = useState<Receipt | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [pdfBusy,    setPdfBusy]    = useState<'share' | 'print' | null>(null);

  const fetchReceipt = useCallback(async (): Promise<Receipt> => {
    const { data } = await api.get(`/rent-payments/${id}`);
    return (data?.data ?? data) as Receipt;
  }, [id]);

  const loadInitial = useCallback(() => {
    setLoading(true);
    fetchReceipt()
      .then(r => { setReceipt(r); setError(null); })
      .catch(e => { setReceipt(null); setError(apiError(e, 'Could not load this receipt.')); })
      .finally(() => setLoading(false));
  }, [fetchReceipt]);

  useEffect(() => { loadInitial(); }, [loadInitial]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    fetchReceipt()
      .then(r => { setReceipt(r); setError(null); })
      .catch(() => {})
      .finally(() => setRefreshing(false));
  }, [fetchReceipt]);

  const doConfirm = useCallback(async () => {
    setConfirming(true);
    try {
      await api.put(`/rent-payments/confirm/${id}`);
      const updated = await fetchReceipt();
      setReceipt(updated);
      milikAlert('Confirmed', 'Receipt has been confirmed and posted to the ledger.');
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to confirm receipt.'));
      // A failed posting is recorded on the receipt; reload so the reason is visible.
      fetchReceipt().then(setReceipt).catch(() => {});
    } finally { setConfirming(false); }
  }, [id, fetchReceipt]);

  const confirm = useCallback(() => {
    if (confirming) return;
    milikAlert(
      'Confirm receipt?',
      'Confirming posts this receipt to the ledger and reduces the tenant balance.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', onPress: doConfirm },
      ],
    );
  }, [confirming, doConfirm]);

  const pdfFilename = `Receipt-${id}.pdf`;

  const onShare = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try {
      await sharePdf(`/rent-payments/${id}/pdf`, pdfFilename);
    } catch (err) {
      milikAlert('Could not share receipt', apiError(err, 'Failed to prepare the receipt PDF.'));
    } finally { setPdfBusy(null); }
  }, [id, pdfBusy, pdfFilename]);

  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try {
      await printPdf(`/rent-payments/${id}/pdf`, pdfFilename);
    } catch (err) {
      milikAlert('Could not print receipt', apiError(err, 'Failed to prepare the receipt PDF.'));
    } finally { setPdfBusy(null); }
  }, [id, pdfBusy, pdfFilename]);

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.receipt }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!receipt) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.receipt }} />
        <ErrorState message={error ?? 'Receipt not found'} onRetry={loadInitial} />
      </Screen>
    );
  }

  const isVoided    = !!(receipt.isReversed || receipt.isCancelled);
  const isFailed    = !isVoided && !receipt.isConfirmed && receipt.postingStatus === 'failed';
  const statusLabel = isVoided ? 'Reversed'
    : isFailed ? 'Failed'
    : receipt.isConfirmed ? 'Confirmed' : 'Pending';
  const statusTone: Tone = isVoided ? 'neutral'
    : isFailed ? 'danger'
    : receipt.isConfirmed ? 'success' : 'warning';

  const s              = receipt.allocationSummary ?? {};
  const unapplied      = Number(s.unapplied ?? 0);
  const allocated      = Math.max(0, Number(receipt.amount || 0) - unapplied);
  const propName       = receipt.unit?.property?.propertyName ?? receipt.unit?.property?.name ?? '';
  const allocations    = receipt.allocations ?? [];
  const method         = PAYMENT_METHOD_LABEL[receipt.paymentMethod ?? ''] ?? receipt.paymentMethod ?? '—';

  const canConfirm     = !receipt.isConfirmed && !isVoided;

  return (
    <>
      <Stack.Screen options={{ title: receipt.receiptNumber ?? T.receipt }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
        >
          {receipt.isConfirmed && !isVoided ? (
            <Notice tone="success" icon="checkmark-circle-outline" text={`Receipt confirmed${receipt.confirmedAt ? ` on ${fmtDate(receipt.confirmedAt)}` : ''}.`} />
          ) : null}
          {isVoided ? (
            <Notice
              tone="neutral"
              icon="ban-outline"
              text={`This receipt has been ${receipt.isReversed ? 'reversed' : 'cancelled'}${receipt.reversalReason ? `: ${receipt.reversalReason}` : '.'}`}
            />
          ) : null}
          {isFailed ? (
            <Notice tone="danger" text={`Ledger posting failed${receipt.postingError ? `: ${receipt.postingError}` : '.'} You can try confirming again.`} />
          ) : null}

          <SummaryHeader
            overline={receipt.receiptNumber || receipt.referenceNumber || undefined}
            title={receipt.tenant?.name ?? 'Unknown tenant'}
            subtitle={[receipt.unit?.unitNumber && `${T.unit} ${receipt.unit.unitNumber}`, propName].filter(Boolean).join(' · ') || undefined}
            status={statusLabel}
            statusTone={statusTone}
            amount={`KES ${fmtMoney(receipt.amount)}`}
            amountCaption={unapplied > 0.009 ? `Unallocated KES ${fmtMoney(unapplied)}` : undefined}
            meta={[
              { icon: 'calendar-outline', text: fmtDate(receipt.paymentDate) },
              { icon: 'wallet-outline', text: method },
            ]}
          />

          <View style={styles.pdfRow}>
            <Button title="Share" icon="share-outline" variant="outline" compact flex loading={pdfBusy === 'share'} disabled={!!pdfBusy} onPress={onShare} />
            <Button title="Print" icon="print-outline" variant="outline" compact flex loading={pdfBusy === 'print'} disabled={!!pdfBusy} onPress={onPrint} />
          </View>

          <Section title={`${T.receipt} details`}>
            <KeyValue
              label={T.tenant}
              value={receipt.tenant?.name ?? 'Unknown tenant'}
              onPress={receipt.tenant?._id ? () => router.push(`/pms/tenants/${receipt.tenant!._id}` as never) : undefined}
            />
            <KeyValue label="Reference no." value={receipt.referenceNumber || '—'} />
            <KeyValue label="Payment method" value={method} />
            {receipt.paymentType ? <KeyValue label="Applies to" value={TYPE_LABEL[receipt.paymentType] ?? receipt.paymentType} /> : null}
            <KeyValue label="Payment date" value={fmtDate(receipt.paymentDate)} />
            {receipt.paidDirectToLandlord
              ? <KeyValue label="Received by" value="Paid directly to landlord" />
              : receipt.cashbook ? <KeyValue label="Cashbook" value={receipt.cashbook} /> : null}
            <KeyValue label="Description" value={receipt.description} last />
          </Section>

          <Section title="Amounts">
            <KeyValue label="Total amount" value={`KES ${fmtMoney(receipt.amount)}`} strong />
            <KeyValue label="Allocated" value={`KES ${fmtMoney(allocated)}`} tone="success" last={unapplied <= 0.009} />
            {unapplied > 0.009 ? <KeyValue label="Unallocated" value={`KES ${fmtMoney(unapplied)}`} tone="warning" last /> : null}
          </Section>

          <Section title="Applied to invoices" padded={false}>
            {allocations.length === 0 ? (
              <Text style={styles.emptyText}>
                {unapplied > 0.009
                  ? 'Not yet allocated to any invoice'
                  : receipt.isConfirmed ? 'No allocation details available' : 'Allocation is worked out when the receipt is confirmed'}
              </Text>
            ) : allocations.map((alloc, i) => {
              const catLabel = alloc.category ? (INVOICE_CATEGORY_LABEL[alloc.category] ?? alloc.category) : '';
              const title = alloc.isPrepayment
                ? (alloc.prepaymentLabel || 'Prepayment')
                : [alloc.invoiceNumber, catLabel].filter(Boolean).join(' · ') || alloc.description || 'Invoice';
              return (
                <View key={`${alloc.invoiceNumber ?? 'a'}-${i}`}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    leadingIcon={alloc.isPrepayment ? 'time-outline' : 'receipt-outline'}
                    title={title}
                    subtitle={alloc.isPrepayment ? 'Held for future invoices' : null}
                    amount={`KES ${fmtMoney(alloc.appliedAmount)}`}
                    amountTone="success"
                  />
                </View>
              );
            })}
            {unapplied > 0.009 ? (
              <View style={styles.unapplied}>
                <Notice tone="warning" text={`KES ${fmtMoney(unapplied)} is not applied to an invoice. It is kept as a prepayment on the tenant account.`} />
              </View>
            ) : null}
          </Section>
        </ScrollView>

        {canConfirm ? (
          <ActionBar>
            <Button title="Confirm receipt" icon="checkmark-circle-outline" flex loading={confirming} onPress={confirm} />
          </ActionBar>
        ) : null}
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  pdfRow:    { flexDirection: 'row', gap: space.sm },
  emptyText: { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl, paddingHorizontal: space.lg },
  unapplied: { padding: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});
