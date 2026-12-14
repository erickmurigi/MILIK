import { useEffect, useState, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Alert } from 'react-native';
import { useSelector } from 'react-redux';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, Segmented, StatStrip, Section, KeyValue, Button, ErrorState, theme, tones,
} from '../../../../../components/milik';
import { fmtMoney, fmtDate, apiError } from '../../../../../utils/pmsFormat';
import { fmtDayMonth, INVOICE_CATEGORY_LABEL } from '../../../../../utils/pmsBilling';
import { shareHtmlPdf, printHtml } from '../../../../../utils/pdfActions';
import { buildTenantStatementHtml } from '../../../../../utils/tenantStatementHtml';
import type { RootState } from '../../../../../redux/store';

type TenantInfo = {
  _id: string; name?: string; balance?: number; tenantCode?: string;
  unit?: { unitNumber?: string; property?: { propertyName?: string; name?: string } | null } | null;
};

type RawInvoice = {
  _id:            string;
  invoiceNumber?: string;
  category?:      string;
  amount:         number;
  invoiceDate?:   string;
  dueDate?:       string;
  createdAt?:     string;
  status?:        string;
  metadata?:      { billItemLabel?: string } | null;
};

type RawNote = {
  _id:         string;
  noteNumber?: string;
  noteType?:   string;
  category?:   string;
  amount:      number;
  noteDate?:   string;
  createdAt?:  string;
  status?:     string;
  description?: string;
};

type RawPayment = {
  _id:              string;
  receiptNumber?:   string;
  referenceNumber?: string;
  description?:     string;
  amount:           number;
  paymentDate?:     string;
  createdAt?:       string;
  isConfirmed?:     boolean;
  isReversed?:      boolean;
  isCancelled?:     boolean;
  reversalOf?:      string | null;
  postingStatus?:   string;
};

type EntryType = 'invoice' | 'debit_note' | 'credit_note' | 'payment';

type Entry = {
  id:          string;
  date:        Date;
  ref:         string;
  description: string;
  debit:       number;
  credit:      number;
  type:        EntryType;
};

type LedgerRow = Entry & { balance: number };

type Period = '3M' | '6M' | '1Y' | 'All';

const PERIODS: { key: Period; label: string }[] = [
  { key: '3M', label: '3 months' }, { key: '6M', label: '6 months' }, { key: '1Y', label: '1 year' }, { key: 'All', label: 'All' },
];

const cutoffDate = (p: Period): Date | null => {
  if (p === 'All') return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (p === '3M') d.setMonth(d.getMonth() - 3);
  else if (p === '6M') d.setMonth(d.getMonth() - 6);
  else if (p === '1Y') d.setFullYear(d.getFullYear() - 1);
  return d;
};

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const fmtAmt = (n: number): string => (n > 0.009 ? fmtMoney(n) : '—');
const fmtBal = (n: number): string => fmtMoney(Math.abs(n));

const TYPE_RANK: Record<EntryType, number> = { invoice: 0, debit_note: 1, credit_note: 2, payment: 3 };

// Same narration style as the web statement: "Rent Charge – September 2026".
const describeInvoice = (inv: RawInvoice, d: Date): string => {
  const cat  = inv.category ?? '';
  const base = inv.metadata?.billItemLabel
    || (cat === 'RENT_CHARGE' ? 'Rent Charge'
      : cat === 'UTILITY_CHARGE' ? 'Utility Charge'
      : cat === 'DEPOSIT_CHARGE' ? 'Deposit Charge'
      : INVOICE_CATEGORY_LABEL[cat] || 'Charge');
  return `${base} – ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
};

const dateOf = (...vals: (string | undefined)[]): Date => {
  for (const v of vals) {
    if (!v) continue;
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
};

// Mirrors the web isActiveReceipt(): confirmed, not reversed / cancelled, not a reversal entry.
const isActiveReceipt = (p: RawPayment) =>
  p.isConfirmed === true && p.isCancelled !== true && p.isReversed !== true && !p.reversalOf &&
  String(p.postingStatus || '').toLowerCase() !== 'reversed';

export default function TenantStatementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const [tenant,     setTenant]     = useState<TenantInfo | null>(null);
  const [invoices,   setInvoices]   = useState<RawInvoice[]>([]);
  const [notes,      setNotes]      = useState<RawNote[]>([]);
  const [payments,   setPayments]   = useState<RawPayment[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [period,     setPeriod]     = useState<Period>('6M');
  const [pdfBusy,    setPdfBusy]    = useState<'share' | 'print' | null>(null);
  const company = useSelector((s: RootState) => s.auth.company);

  const load = useCallback(async () => {
    try {
      // One round trip: tenant + invoices + credit/debit notes + confirmed receipts.
      const { data } = await api.get(`/tenants/${id}/statement-bundle`);
      setTenant(data?.tenant ?? null);
      setInvoices(Array.isArray(data?.invoices) ? data.invoices : []);
      setNotes(Array.isArray(data?.invoiceNotes) ? data.invoiceNotes : []);
      setPayments(Array.isArray(data?.receipts?.items) ? data.receipts.items : []);
      setError(null);
    } catch (e) {
      setError(apiError(e, 'Could not load the statement.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const { rows, totalCharged, totalPaid, openingBalance, closingBalance } = useMemo(() => {
    const all: Entry[] = [];

    for (const inv of invoices) {
      const st = String(inv.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'reversed') continue;
      const d = dateOf(inv.invoiceDate, inv.createdAt, inv.dueDate);
      all.push({
        id: inv._id, date: d, type: 'invoice',
        ref: inv.invoiceNumber || '',
        description: describeInvoice(inv, d),
        debit: Number(inv.amount || 0), credit: 0,
      });
    }

    for (const n of notes) {
      const st = String(n.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'reversed') continue;
      const isCredit = String(n.noteType || '').toUpperCase() === 'CREDIT_NOTE';
      const amt = Math.abs(Number(n.amount || 0));
      all.push({
        id: n._id, date: dateOf(n.noteDate, n.createdAt), type: isCredit ? 'credit_note' : 'debit_note',
        ref: n.noteNumber || '',
        description: n.description || (isCredit ? 'Credit Note' : 'Debit Note'),
        debit: isCredit ? 0 : amt, credit: isCredit ? amt : 0,
      });
    }

    for (const p of payments) {
      if (!isActiveReceipt(p)) continue;
      all.push({
        id: p._id, date: dateOf(p.paymentDate, p.createdAt), type: 'payment',
        ref: p.receiptNumber || p.referenceNumber || '',
        description: p.referenceNumber ? `Payment – ${p.referenceNumber}` : 'Payment',
        debit: 0, credit: Math.abs(Number(p.amount || 0)),
      });
    }

    all.sort((a, b) => a.date.getTime() - b.date.getTime() || TYPE_RANK[a.type] - TYPE_RANK[b.type]);

    // Everything before the cut-off is folded into an opening balance.
    const cutoff = cutoffDate(period);
    let opening = 0;
    const inPeriod: Entry[] = [];
    for (const e of all) {
      if (cutoff && e.date < cutoff) opening += e.debit - e.credit;
      else inPeriod.push(e);
    }

    let balance = opening;
    let charged = 0;
    let paid = 0;
    const ledger: LedgerRow[] = inPeriod.map(e => {
      balance += e.debit - e.credit;
      charged += e.debit;
      paid    += e.credit;
      return { ...e, balance };
    });

    return { rows: ledger, totalCharged: charged, totalPaid: paid, openingBalance: opening, closingBalance: balance };
  }, [invoices, notes, payments, period]);

  const accountBalance = Number(tenant?.balance ?? 0);

  // The PDF is the statement exactly as shown: same period, opening balance, rows and totals.
  const statementHtml = useCallback(() => {
    const cutoff = cutoffDate(period);
    const today = fmtDate(new Date());
    const logo = company?.logo ? (String(company.logo).startsWith('http') ? company.logo : `https://milikproperty.com${company.logo}`) : null;
    const unit = tenant?.unit;
    return buildTenantStatementHtml({
      companyName: company?.companyName || 'Milik',
      logoUrl: logo,
      tenantName: tenant?.name || 'Tenant',
      tenantCode: tenant?.tenantCode,
      unitLabel: [unit?.unitNumber && `Unit ${unit.unitNumber}`, unit?.property?.propertyName || unit?.property?.name].filter(Boolean).join(', '),
      periodLabel: cutoff ? `${fmtDate(cutoff)} to ${today}` : `All transactions to ${today}`,
      opening: openingBalance,
      hasOpening: Math.abs(openingBalance) > 0.009,
      rows,
      totalCharged, totalPaid, closing: closingBalance,
    });
  }, [company, tenant, period, rows, openingBalance, closingBalance, totalCharged, totalPaid]);

  const pdfName = `Statement-${(tenant?.tenantCode || tenant?.name || 'tenant').replace(/[^\w-]+/g, '_')}.pdf`;

  const onShare = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try { await shareHtmlPdf(statementHtml(), pdfName); }
    catch (err) { Alert.alert('Could not share statement', apiError(err, 'Failed to prepare the statement PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, statementHtml, pdfName]);

  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try { await printHtml(statementHtml()); }
    catch (err) { Alert.alert('Could not print statement', apiError(err, 'Failed to prepare the statement.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, statementHtml]);

  if (loading) {
    return <><Stack.Screen options={{ title: 'Statement' }} /><Screen><MilikLoader fullscreen /></Screen></>;
  }

  if (error && !tenant) {
    return (
      <>
        <Stack.Screen options={{ title: 'Statement' }} />
        <Screen><ErrorState message={error} onRetry={() => { setLoading(true); load(); }} /></Screen>
      </>
    );
  }

  const owing = (n: number) => (n > 0.009 ? tones.danger.fg : tones.success.fg);
  const drCr = (n: number) => (n > 0.009 ? ' DR' : n < -0.009 ? ' CR' : '');

  return (
    <>
      <Stack.Screen options={{ title: tenant?.name ? `${tenant.name} — Statement` : 'Statement' }} />
      <Screen>
        <Segmented items={PERIODS} value={period} onChange={setPeriod} icon="calendar-outline" />
        <StatStrip items={[
          { label: 'Invoiced', value: fmtMoney(totalCharged) },
          { label: 'Received', value: fmtMoney(totalPaid), tone: 'success' },
          { label: 'Net balance', value: `${fmtBal(closingBalance)}${drCr(closingBalance)}`, tone: closingBalance > 0.009 ? 'danger' : 'success' },
        ]} />

        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); load(); }}
              tintColor={theme.color.primary}
            />
          }
        >
          {/* Server-side account balance (authoritative) */}
          {tenant?.balance != null ? (
            <Section>
              <KeyValue
                label="Current account balance"
                value={accountBalance > 0.009 ? `KES ${fmtMoney(accountBalance)}`
                  : accountBalance < -0.009 ? `CR ${fmtMoney(-accountBalance)}` : 'Settled'}
                tone={accountBalance > 0.009 ? 'danger' : 'success'}
                strong
                last
              />
            </Section>
          ) : null}

          {/* Running balance table — scrolls sideways on narrow phones */}
          <Section title={`Transactions · ${rows.length}`} padded={false}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.tableInner}>
                <View style={[styles.tableRow, styles.tableHeader]}>
                  <Text style={[styles.th, styles.colDate]}>Date</Text>
                  <Text style={[styles.th, styles.colDesc]}>Description</Text>
                  <Text style={[styles.th, styles.colAmt, styles.right]}>Debit</Text>
                  <Text style={[styles.th, styles.colAmt, styles.right]}>Credit</Text>
                  <Text style={[styles.th, styles.colAmt, styles.right]}>Balance</Text>
                </View>

                {Math.abs(openingBalance) > 0.009 && (
                  <View style={[styles.tableRow, styles.rowOpening]}>
                    <Text style={[styles.td, styles.colDate, styles.muted]}>B/F</Text>
                    <Text style={[styles.td, styles.colDesc, styles.muted, { fontStyle: 'italic' }]}>Opening balance</Text>
                    <Text style={[styles.td, styles.colAmt, styles.right, styles.muted]}>—</Text>
                    <Text style={[styles.td, styles.colAmt, styles.right, styles.muted]}>—</Text>
                    <Text style={[styles.td, styles.tdBold, styles.colAmt, styles.right, { color: owing(openingBalance) }]}>
                      {fmtBal(openingBalance)}
                    </Text>
                  </View>
                )}

                {rows.length === 0 && Math.abs(openingBalance) <= 0.009 ? (
                  <View style={styles.emptyWrap}>
                    <Text style={styles.emptyText}>No transactions in this period</Text>
                  </View>
                ) : (
                  rows.map((row, i) => (
                    <View key={`${row.type}-${row.id}`} style={[styles.tableRow, i === rows.length - 1 && styles.tableRowLast]}>
                      <Text style={[styles.td, styles.colDate]} numberOfLines={1}>{fmtDayMonth(row.date)}</Text>
                      <View style={[styles.colDesc, styles.descCell]}>
                        <Text style={styles.descText} numberOfLines={2}>{row.description}</Text>
                        {row.ref ? <Text style={styles.refText} numberOfLines={1}>{row.ref}</Text> : null}
                      </View>
                      <Text style={[styles.td, styles.colAmt, styles.right, row.debit > 0 ? null : styles.muted]}>
                        {fmtAmt(row.debit)}
                      </Text>
                      <Text style={[styles.td, styles.colAmt, styles.right, row.credit > 0 ? { color: tones.success.fg } : styles.muted]}>
                        {fmtAmt(row.credit)}
                      </Text>
                      <Text style={[styles.td, styles.tdBold, styles.colAmt, styles.right, { color: owing(row.balance) }]}>
                        {fmtBal(row.balance)}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            </ScrollView>
          </Section>

          <View style={styles.pdfRow}>
            <Button title="Share" icon="share-outline" variant="outline" compact flex loading={pdfBusy === 'share'} disabled={!!pdfBusy} onPress={onShare} />
            <Button title="Print" icon="print-outline" variant="outline" compact flex loading={pdfBusy === 'print'} disabled={!!pdfBusy} onPress={onPrint} />
          </View>
        </ScrollView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },

  tableInner: { minWidth: 500 },

  tableRow:     { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider, backgroundColor: color.surface },
  tableRowLast: { borderBottomWidth: 0 },
  tableHeader:  { backgroundColor: color.primary, borderBottomWidth: 0 },
  rowOpening:   { backgroundColor: color.surfaceAlt },

  th: {
    fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: '#fff',
    paddingVertical: 8, paddingHorizontal: 8,
  },
  td:     { fontSize: 12, color: color.text, paddingVertical: 10, paddingHorizontal: 8, fontVariant: ['tabular-nums'] },
  tdBold: { fontWeight: '800' },
  muted:  { color: color.textFaint },

  descCell: { paddingVertical: 8, paddingHorizontal: 8, gap: 2, justifyContent: 'center' },
  descText: { fontSize: 12, color: color.text },
  refText:  { fontSize: 10.5, color: color.textMuted },

  colDate: { width: 64 },
  colDesc: { width: 170 },
  colAmt:  { width: 88 },
  right:   { textAlign: 'right' },

  emptyWrap: { padding: 28, alignItems: 'center' },
  emptyText: { fontSize: 13, color: color.textMuted },

  pdfRow: { flexDirection: 'row', gap: space.sm },
});
