import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, Notice, ErrorState, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { fmtMoney, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { invoiceStatusOf, INVOICE_STATUS_LABEL, invoiceCategoryLabel, rowsOf } from '../../../../utils/pmsBilling';
import { sharePdf, printPdf } from '../../../../utils/pdfActions';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

type Note = {
  _id:            string;
  noteType?:      string;
  noteNumber?:    string;
  amount:         number;
  noteDate?:      string;
  description?:   string;
  status?:        string;
  sourceInvoice?: { _id?: string } | string | null;
};

type ReceiptApplication = {
  receiptId?:     string;
  receiptNumber?: string;
  receiptDate?:   string;
  appliedAmount:  number;
};

type InvoiceDetail = {
  _id:              string;
  invoiceNumber?:   string;
  status?:          string;
  computedStatus?:  string;
  category?:        string;
  metadata?:        { billItemKey?: string; billItemLabel?: string } | null;
  amount:           number;
  adjustedAmount?:  number;
  creditNoteTotal?: number;
  debitNoteTotal?:  number;
  appliedAmount?:   number;
  outstanding?:     number;
  invoiceDate?:     string;
  bookingDate?:     string;
  dueDate?:         string;
  description?:     string;
  tenantId?:        string;
  tenantName?:      string;
  unit?:            string;
  property?:        string;
  receiptApplications?: ReceiptApplication[];
};

const STATUS_TONE: Record<string, Tone> = {
  pending:        'danger',
  partially_paid: 'warning',
  paid:           'success',
  cancelled:      'neutral',
  reversed:       'neutral',
};

// Server list rows -> the flat shape this screen renders.
const fromServer = (raw: Record<string, any>): InvoiceDetail => {
  const T = currentTerms();
  const t = raw.tenant && typeof raw.tenant === 'object' ? raw.tenant : null;
  return {
    _id:             String(raw._id),
    invoiceNumber:   raw.invoiceNumber,
    status:          raw.status,
    computedStatus:  raw.computedStatus,
    category:        raw.category,
    metadata:        raw.metadata ?? null,
    amount:          Number(raw.amount ?? 0),
    adjustedAmount:  raw.adjustedAmount != null ? Number(raw.adjustedAmount) : undefined,
    creditNoteTotal: raw.creditNoteTotal != null ? Number(raw.creditNoteTotal) : undefined,
    debitNoteTotal:  raw.debitNoteTotal != null ? Number(raw.debitNoteTotal) : undefined,
    appliedAmount:   raw.appliedAmount != null ? Number(raw.appliedAmount) : undefined,
    outstanding:     raw.outstanding != null ? Number(raw.outstanding) : undefined,
    invoiceDate:     raw.invoiceDate,
    bookingDate:     raw.bookingDate,
    dueDate:         raw.dueDate,
    description:     raw.description,
    tenantId:        t?._id ?? (typeof raw.tenant === 'string' ? raw.tenant : undefined),
    tenantName:      t?.name,
    unit:            raw.unit?.unitNumber ? `${T.unit} ${raw.unit.unitNumber}` : undefined,
    property:        raw.property?.propertyName ?? raw.property?.name,
    receiptApplications: Array.isArray(raw.receiptApplications) ? raw.receiptApplications : undefined,
  };
};

export default function InvoiceDetailScreen() {
  const T = useTerms();
  const router = useRouter();
  const p = useLocalSearchParams<Record<string, string>>();
  const id = String(p.id ?? '');

  // Render instantly from what the list passed, then replace with the server record.
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(() =>
    p.invoiceNumber || p.amount
      ? {
          _id: id,
          invoiceNumber: p.invoiceNumber || undefined,
          status:        p.status || undefined,
          category:      p.category || undefined,
          amount:        Number(p.amount ?? 0),
          outstanding:   p.outstanding ? Number(p.outstanding) : undefined,
          invoiceDate:   p.invoiceDate || undefined,
          dueDate:       p.dueDate || undefined,
          description:   p.description || undefined,
          tenantId:      p.tenantId || undefined,
          tenantName:    p.tenantName || undefined,
          unit:          p.unit || undefined,
          property:      p.property || undefined,
        }
      : null,
  );
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);
  const [error,        setError]        = useState<string | null>(null);
  const [stale,        setStale]        = useState(false);
  const [notes,        setNotes]        = useState<Note[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [pdfBusy,      setPdfBusy]      = useState<'share' | 'print' | null>(null);

  const load = useCallback(async () => {
    let found: InvoiceDetail | null = null;
    let failure: unknown = null;

    // 1) Cheapest path that works on every server version: the tenant's invoice list narrowed by number.
    if (p.tenantId && p.invoiceNumber) {
      try {
        const { data } = await api.get('/tenant-invoices', {
          // includeCancelled: a reversed/cancelled invoice must open (shown as reversed), not "not found"
          params: { tenant: p.tenantId, invoiceNumber: p.invoiceNumber, includeSnapshots: 'true', includeCancelled: 'true' },
        });
        const hit = rowsOf<Record<string, any>>(data).find(r => String(r._id) === id);
        if (hit) found = fromServer(hit);
      } catch (e) { failure = e; }
    }
    // 2) Direct lookup by id (deep links that only carry the id).
    if (!found) {
      try {
        const { data } = await api.get(`/tenant-invoices/${id}`);
        found = fromServer(data?.data ?? data);
      } catch (e) { failure = failure ?? e; }
    }

    if (found) {
      setInvoice(found);
      setError(null);
      setStale(false);
    } else if (!invoice) {
      setError(apiError(failure, 'Could not load this invoice.'));
    } else {
      setStale(true);
    }
    return found;
  }, [id, p.tenantId, p.invoiceNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadNotes = useCallback(async (tenantId?: string) => {
    if (!tenantId) return;
    setNotesLoading(true);
    try {
      const { data } = await api.get('/tenant-invoices/notes', { params: { tenant: tenantId } });
      setNotes(
        rowsOf<Note>(data).filter(n => {
          const src = typeof n.sourceInvoice === 'object' ? n.sourceInvoice?._id : n.sourceInvoice;
          const st  = String(n.status || '').toLowerCase();
          return String(src ?? '') === id && st !== 'cancelled' && st !== 'reversed';
        }),
      );
    } catch { setNotes([]); }
    finally { setNotesLoading(false); }
  }, [id]);

  const loadAll = useCallback(async () => {
    const found = await load();
    await loadNotes(found?.tenantId ?? invoice?.tenantId ?? p.tenantId);
    setLoading(false);
    setRefreshing(false);
  }, [load, loadNotes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadAll(); }, [loadAll]);

  const pdfFilename = `Invoice-${id}.pdf`;

  const onShare = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try {
      await sharePdf(`/tenant-invoices/${id}/pdf`, pdfFilename);
    } catch (err) {
      milikAlert('Could not share invoice', apiError(err, 'Failed to prepare the invoice PDF.'));
    } finally { setPdfBusy(null); }
  }, [id, pdfBusy, pdfFilename]);

  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try {
      await printPdf(`/tenant-invoices/${id}/pdf`, pdfFilename);
    } catch (err) {
      milikAlert('Could not print invoice', apiError(err, 'Failed to prepare the invoice PDF.'));
    } finally { setPdfBusy(null); }
  }, [id, pdfBusy, pdfFilename]);

  if (loading && !invoice) {
    return (
      <Screen>
        <Stack.Screen options={{ title: p.invoiceNumber || T.invoice }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!invoice) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.invoice }} />
        <ErrorState message={error ?? 'Invoice not found'} onRetry={() => { setLoading(true); loadAll(); }} />
      </Screen>
    );
  }

  const st          = invoiceStatusOf(invoice);
  const total       = Number(invoice.adjustedAmount ?? invoice.amount ?? 0);
  const isVoided    = st === 'reversed' || st === 'cancelled';
  const hasOutstanding = invoice.outstanding != null;
  // A reversed/cancelled invoice's stored `outstanding` snapshot is stale pre-reversal data
  // (the server only recomputes it for active invoices) — always treat it as settled here,
  // regardless of what's still sitting in that field.
  const outstanding = isVoided || st === 'paid'
    ? 0
    : hasOutstanding ? Number(invoice.outstanding) : Math.max(0, total - Number(invoice.appliedAmount ?? 0));
  const paid        = invoice.appliedAmount != null ? Number(invoice.appliedAmount) : Math.max(0, total - outstanding);
  const canPay      = !isVoided && outstanding > 0.009;
  const allocations = invoice.receiptApplications ?? [];
  const creditNotes = Number(invoice.creditNoteTotal ?? 0);
  const debitNotes  = Number(invoice.debitNoteTotal ?? 0);

  const showAdjust  = creditNotes > 0.009 || debitNotes > 0.009;

  return (
    <>
      <Stack.Screen options={{ title: invoice.invoiceNumber ?? T.invoice }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); loadAll(); }}
              tintColor={theme.color.primary}
            />
          }
        >
          {isVoided ? <Notice tone="neutral" icon="ban-outline" text={`This invoice has been ${st}.`} /> : null}
          {stale ? <Notice tone="warning" icon="cloud-offline-outline" text="Could not refresh. Showing the details saved from the list." /> : null}

          <SummaryHeader
            overline={invoice.invoiceNumber || undefined}
            title={invoice.tenantName || 'Unknown tenant'}
            subtitle={[invoice.unit, invoice.property].filter(Boolean).join(' · ') || undefined}
            status={st}
            statusTone={STATUS_TONE[st] ?? 'danger'}
            amount={`KES ${fmtMoney(total)}`}
            amountCaption={!isVoided && outstanding > 0.009 ? `Outstanding KES ${fmtMoney(outstanding)}` : undefined}
            meta={[
              { icon: 'pricetag-outline', text: invoiceCategoryLabel(invoice.category, invoice.metadata) },
              { icon: 'calendar-outline', text: invoice.dueDate ? `Due ${fmtDate(invoice.dueDate)}` : null },
            ]}
          />

          <View style={styles.pdfRow}>
            <Button title="Share" icon="share-outline" variant="outline" compact flex loading={pdfBusy === 'share'} disabled={!!pdfBusy} onPress={onShare} />
            <Button title="Print" icon="print-outline" variant="outline" compact flex loading={pdfBusy === 'print'} disabled={!!pdfBusy} onPress={onPrint} />
          </View>

          <Section title={`${T.invoice} details`}>
            <KeyValue
              label={T.tenant}
              value={invoice.tenantName || 'Unknown tenant'}
              onPress={invoice.tenantId ? () => router.push(`/pms/tenants/${invoice.tenantId}` as never) : undefined}
            />
            <KeyValue label="Status" value={INVOICE_STATUS_LABEL[st] ?? st} />
            <KeyValue label="Category" value={invoiceCategoryLabel(invoice.category, invoice.metadata)} />
            <KeyValue label={`${T.invoice} date`} value={fmtDate(invoice.invoiceDate)} />
            {invoice.bookingDate && fmtDate(invoice.bookingDate) !== fmtDate(invoice.invoiceDate)
              ? <KeyValue label="Booking date" value={fmtDate(invoice.bookingDate)} /> : null}
            <KeyValue label="Due date" value={invoice.dueDate ? fmtDate(invoice.dueDate) : ''} last={!invoice.description} />
            {invoice.description ? <KeyValue label="Description" value={invoice.description} last /> : null}
          </Section>

          <Section title="Amounts">
            {showAdjust ? <KeyValue label="Original amount" value={`KES ${fmtMoney(invoice.amount)}`} /> : null}
            {creditNotes > 0.009 ? <KeyValue label="Credit notes" value={`− KES ${fmtMoney(creditNotes)}`} tone="success" /> : null}
            {debitNotes > 0.009 ? <KeyValue label="Debit notes" value={`+ KES ${fmtMoney(debitNotes)}`} tone="danger" /> : null}
            <KeyValue label="Total charged" value={`KES ${fmtMoney(total)}`} />
            <KeyValue label="Amount paid" value={`KES ${fmtMoney(paid)}`} tone="success" />
            <KeyValue
              label="Outstanding"
              value={`KES ${fmtMoney(outstanding)}`}
              tone={outstanding > 0.009 ? 'danger' : 'success'}
              strong
              last
            />
          </Section>

          <Section title={`Payment allocations${allocations.length ? ` · ${allocations.length}` : ''}`} padded={false}>
            {allocations.length === 0 ? (
              <Text style={styles.emptyText}>No payments recorded yet</Text>
            ) : allocations.map((a, i) => (
              <View key={`${a.receiptId ?? a.receiptNumber ?? 'r'}-${i}`}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  leadingIcon="receipt-outline"
                  title={a.receiptNumber || T.receipt}
                  subtitle={fmtDate(a.receiptDate)}
                  amount={`KES ${fmtMoney(a.appliedAmount)}`}
                  amountTone="success"
                  onPress={a.receiptId ? () => router.push(`/pms/receipts/${a.receiptId}` as never) : undefined}
                  chevron={!!a.receiptId}
                />
              </View>
            ))}
          </Section>

          <Section title="Adjustments and notes" padded={false}>
            {notesLoading ? (
              <ActivityIndicator size="small" color={theme.color.primary} style={{ marginVertical: theme.space.lg }} />
            ) : notes.length === 0 ? (
              <Text style={styles.emptyText}>No adjustments on this invoice</Text>
            ) : notes.map((note, i) => {
              const isCredit = String(note.noteType || '').toUpperCase() === 'CREDIT_NOTE';
              return (
                <View key={note._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={`${isCredit ? 'Credit note' : 'Debit note'}${note.noteNumber ? ` · ${note.noteNumber}` : ''}`}
                    subtitle={note.description}
                    meta={note.noteDate ? fmtDate(note.noteDate) : null}
                    amount={`${isCredit ? '−' : '+'} KES ${fmtMoney(Math.abs(note.amount))}`}
                    amountTone={isCredit ? 'success' : 'danger'}
                  />
                </View>
              );
            })}
          </Section>
        </ScrollView>

        {canPay && invoice.tenantId ? (
          <ActionBar>
            <Button
              title="Record payment"
              icon="card-outline"
              flex
              onPress={() =>
                router.push(
                  `/pms/receipts/new?tenant=${invoice.tenantId}&tenantName=${encodeURIComponent(invoice.tenantName ?? '')}&invoice=${id}` as never
                )
              }
            />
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
  emptyText: { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl },
});
