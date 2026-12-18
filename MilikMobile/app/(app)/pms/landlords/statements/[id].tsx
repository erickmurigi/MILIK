import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, TextField, FieldRow, FieldLabel, ActionBar, Button, IconButton, Notice, ErrorState, theme,
} from '../../../../../components/milik';
import { DateField } from '../../../../../components/ui/DateField';
import { fmtKES, fmtDate, apiError, cleanDecimal, todayISO } from '../../../../../utils/pmsFormat';
import { sharePdf, printPdf } from '../../../../../utils/pdfActions';
import { STATEMENT_STATUS_CFG, STATEMENT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/processedStatement';
import { milikAlert } from '../../../../../components/milik/dialog';
import { useTerms } from '../../../../../utils/terms';

type HistoryEntry = {
  amount: number;
  paymentDate?: string;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  notes?: string | null;
};

type Statement = {
  _id:                 string;
  periodStart?:        string;
  periodEnd?:          string;
  status:              string;
  landlord?: { _id?: string; landlordName?: string } | null;
  property?: { _id?: string; propertyCode?: string; propertyName?: string; name?: string } | null;
  sourceStatement?: { _id?: string; statementNumber?: string } | string | null;
  commissionPercentage?: number;
  commissionAmount?:     number;
  commissionTaxAmount?:  number;
  commissionGrossAmount?: number;
  totalRentInvoiced?:    number;
  totalRentReceived?:    number;
  totalExpenses?:        number;
  netAmountDue?:         number;
  netAfterExpenses?:     number;
  amountPaid?:           number;
  balanceDue?:           number;
  isNegativeStatement?:  boolean;
  amountPayableByLandlordToManager?: number;
  amountRecovered?:      number;
  recoveryBalance?:      number;
  paymentHistory?:   HistoryEntry[];
  recoveryHistory?:  HistoryEntry[];
  managementFeeInvoiceNumber?: string | null;
};

/** A document line with share + print icon buttons (local; candidate for the shared kit). */
function DocRow({ label, busy, onShare, onPrint, last }: {
  label: string; busy: 'share' | 'print' | null; onShare: () => void; onPrint: () => void; last?: boolean;
}) {
  return (
    <View style={[styles.docRow, !last && styles.docDivider]}>
      <Text style={styles.docLabel}>{label}</Text>
      {busy ? <ActivityIndicator size="small" color={theme.color.primary} style={{ width: 34 }} /> : null}
      <IconButton icon="share-outline" label={`Share ${label.toLowerCase()}`} onPress={onShare} />
      <IconButton icon="print-outline" label={`Print ${label.toLowerCase()}`} onPress={onPrint} />
    </View>
  );
}

/** Single-choice chips (local; candidate for the shared kit). */
function ChoiceChips<K extends string>({ label, required, options, value, onChange }: {
  label?: string; required?: boolean; options: readonly { value: K; label: string }[]; value: K; onChange: (v: K) => void;
}) {
  return (
    <View style={chip.field}>
      {label ? <FieldLabel label={label} required={required} /> : null}
      <View style={chip.row}>
        {options.map(o => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [chip.chip, active && chip.active, pressed && !active && chip.pressed]}
            >
              <Text style={[chip.txt, active && chip.txtActive]} numberOfLines={1}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const chip = StyleSheet.create({
  field:     { gap: 6 },
  row:       { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
  chip:      { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: theme.radius.sm, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface },
  active:    { backgroundColor: theme.color.primary, borderColor: theme.color.primary },
  pressed:   { backgroundColor: theme.color.pressed },
  txt:       { fontSize: 13, fontWeight: '600', color: theme.color.textSecondary },
  txtActive: { color: '#fff' },
});

type ActionMode = null | 'pay' | 'recover';

export default function ProcessedStatementDetailScreen() {
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [statement,  setStatement]  = useState<Statement | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [pdfBusy,    setPdfBusy]    = useState<string | null>(null);

  const [actionMode, setActionMode] = useState<ActionMode>(null);
  const [submitting, setSubmitting] = useState(false);
  const [amount,          setAmount]          = useState('');
  const [date,            setDate]            = useState(todayISO());
  const [paymentMethod,   setPaymentMethod]   = useState('bank_transfer');
  const [cashbook,        setCashbook]        = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes,           setNotes]           = useState('');

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const { data } = await api.get(`/processed-statements/detail/${id}`);
      setStatement(data?.statement ?? null);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this statement.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const openAction = (mode: ActionMode, defaultAmount: number) => {
    setAmount(defaultAmount > 0 ? defaultAmount.toFixed(2) : '');
    setDate(todayISO());
    setPaymentMethod('bank_transfer');
    setCashbook('');
    setReferenceNumber('');
    setNotes('');
    setActionMode(mode);
  };

  const outstandingBalance = Math.max(Number(statement?.balanceDue ?? 0), 0);
  const outstandingRecovery = Math.max(
    Number(statement?.amountPayableByLandlordToManager ?? 0) - Number(statement?.amountRecovered ?? 0),
    0
  );

  const submitAction = async () => {
    if (!statement) return;
    const amt = parseFloat(amount) || 0;
    if (amt <= 0) { milikAlert('Required', 'Enter a valid amount.'); return; }
    const cap = actionMode === 'pay' ? outstandingBalance : outstandingRecovery;
    if (amt > cap + 0.009) {
      milikAlert('Too much', `Amount cannot exceed the outstanding ${actionMode === 'pay' ? 'balance' : 'recovery'} of ${fmtKES(cap)}.`);
      return;
    }
    setSubmitting(true);
    try {
      const path = actionMode === 'pay' ? '/landlord-payments/pay' : '/landlord-payments/record-recovery';
      const body: Record<string, any> = {
        statementId: statement._id,
        amount: amt,
        paymentMethod,
        cashbook: cashbook.trim() || undefined,
        referenceNumber: referenceNumber.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      if (actionMode === 'pay') body.paymentDate = date; else body.recoveryDate = date;

      const { data } = await api.post(path, body);
      const updated = data?.data?.statement;
      if (updated) setStatement(updated);
      else await load('refresh');
      setActionMode(null);
      milikAlert('Done', data?.message || 'Recorded successfully.');
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to record this action.'));
    } finally { setSubmitting(false); }
  };

  const shareManagementFeePdf = async (mode: 'share' | 'print') => {
    if (!statement) return;
    setPdfBusy(mode === 'share' ? 'mf-share' : 'mf-print');
    try {
      const filename = `Management-Fee-${statement.managementFeeInvoiceNumber || statement._id}.pdf`;
      const path = `/processed-statements/${statement._id}/management-fee-invoice-pdf`;
      if (mode === 'share') await sharePdf(path, filename); else await printPdf(path, filename);
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to prepare the management fee invoice.'));
    } finally { setPdfBusy(null); }
  };

  const shareStatementPdf = async (mode: 'share' | 'print') => {
    const sourceId = typeof statement?.sourceStatement === 'string'
      ? statement.sourceStatement
      : statement?.sourceStatement?._id;
    if (!sourceId) return;
    setPdfBusy(mode === 'share' ? 'st-share' : 'st-print');
    try {
      const filename = `Statement-${sourceId}.pdf`;
      const path = `/statements/${sourceId}/pdf`;
      if (mode === 'share') await sharePdf(path, filename); else await printPdf(path, filename);
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to prepare the statement PDF.'));
    } finally { setPdfBusy(null); }
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Statement' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!statement) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Statement' }} />
        <ErrorState message={error ?? 'Statement not found'} onRetry={() => load()} />
      </Screen>
    );
  }

  const sc = STATEMENT_STATUS_CFG[statement.status] ?? STATEMENT_STATUS_CFG.unpaid;
  const propName = statement.property?.propertyName || statement.property?.name || '';
  const isNegative = !!statement.isNegativeStatement;
  const hasSourceStatement = !!(typeof statement.sourceStatement === 'string'
    ? statement.sourceStatement
    : statement.sourceStatement?._id);
  const canPay = statement.status !== 'reversed' && !isNegative && outstandingBalance > 0.009;
  const canRecover = statement.status !== 'reversed' && isNegative && outstandingRecovery > 0.009;
  const hasFeeInvoice = (statement.commissionGrossAmount ?? 0) > 0.009;
  const history = (isNegative ? statement.recoveryHistory : statement.paymentHistory) ?? [];
  const busyOf = (prefix: string): 'share' | 'print' | null =>
    pdfBusy === `${prefix}-share` ? 'share' : pdfBusy === `${prefix}-print` ? 'print' : null;

  return (
    <>
      <Stack.Screen options={{ title: statement.landlord?.landlordName || 'Statement' }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
          >
            <SummaryHeader
              title={statement.landlord?.landlordName || 'Unknown landlord'}
              subtitle={[propName, statement.periodStart ? `${fmtDate(statement.periodStart)} – ${fmtDate(statement.periodEnd)}` : null].filter(Boolean).join(' · ') || undefined}
              status={sc.label}
              statusTone={sc.tone}
              amount={fmtKES(isNegative ? outstandingRecovery : outstandingBalance)}
              amountCaption={isNegative ? 'Recovery balance' : 'Balance due'}
            />

            {isNegative ? (
              <Notice tone="danger" text={`This is a negative statement. The landlord owes the company ${fmtKES(outstandingRecovery)}.`} />
            ) : null}

            <Section title="Financial summary">
              <KeyValue label={`${T.rent} invoiced`} value={fmtKES(statement.totalRentInvoiced ?? 0)} />
              <KeyValue label={`${T.rent} received`} value={fmtKES(statement.totalRentReceived ?? 0)} />
              {Number(statement.totalExpenses ?? 0) > 0.009 ? (
                <KeyValue label="Expenses" value={`− ${fmtKES(statement.totalExpenses)}`} tone="danger" />
              ) : null}
              <KeyValue
                label="Commission"
                value={`${fmtKES(statement.commissionAmount ?? 0)}${Number(statement.commissionPercentage ?? 0) > 0 ? ` (${statement.commissionPercentage}%)` : ''}`}
              />
              {Number(statement.commissionTaxAmount ?? 0) > 0.009 ? (
                <KeyValue label="Commission tax" value={fmtKES(statement.commissionTaxAmount)} />
              ) : null}
              {isNegative ? (
                <>
                  <KeyValue label={`${T.landlord} owes`} value={fmtKES(statement.amountPayableByLandlordToManager ?? 0)} tone="danger" />
                  <KeyValue label="Recovered" value={fmtKES(statement.amountRecovered ?? 0)} tone="success" />
                  <KeyValue label="Recovery balance" value={fmtKES(outstandingRecovery)} tone={outstandingRecovery > 0.009 ? 'danger' : 'success'} strong last />
                </>
              ) : (
                <>
                  <KeyValue label="Net amount due" value={fmtKES(statement.netAmountDue ?? 0)} />
                  <KeyValue label="Amount paid" value={fmtKES(statement.amountPaid ?? 0)} tone="success" />
                  <KeyValue label="Balance due" value={fmtKES(outstandingBalance)} tone={outstandingBalance > 0.009 ? 'danger' : 'success'} strong last />
                </>
              )}
            </Section>

            {hasFeeInvoice || hasSourceStatement ? (
              <Section title="Documents">
                {hasFeeInvoice ? (
                  <DocRow
                    label="Management fee invoice"
                    busy={busyOf('mf')}
                    onShare={() => { if (!pdfBusy) shareManagementFeePdf('share'); }}
                    onPrint={() => { if (!pdfBusy) shareManagementFeePdf('print'); }}
                    last={!hasSourceStatement}
                  />
                ) : null}
                {hasSourceStatement ? (
                  <DocRow
                    label="Statement"
                    busy={busyOf('st')}
                    onShare={() => { if (!pdfBusy) shareStatementPdf('share'); }}
                    onPrint={() => { if (!pdfBusy) shareStatementPdf('print'); }}
                    last
                  />
                ) : null}
              </Section>
            ) : null}

            {(statement.paymentHistory?.length || statement.recoveryHistory?.length) ? (
              <Section title={isNegative ? 'Recovery history' : 'Payment history'}>
                {history.map((h, i) => (
                  <View key={i} style={[styles.historyRow, i < history.length - 1 && styles.docDivider]}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.historyMeta} numberOfLines={1}>
                        {[fmtDate(h.paymentDate), h.paymentMethod, h.paymentReference].filter(Boolean).join(' · ')}
                      </Text>
                      {h.notes ? <Text style={styles.historyNotes}>{h.notes}</Text> : null}
                    </View>
                    <Text style={styles.historyAmount}>{fmtKES(h.amount)}</Text>
                  </View>
                ))}
              </Section>
            ) : null}

            {actionMode ? (
              <Section title={actionMode === 'pay' ? 'Pay landlord' : 'Record recovery'}>
                <View style={styles.formBody}>
                  <FieldRow>
                    <TextField
                      label="Amount"
                      required
                      prefix="KES"
                      value={amount}
                      onChangeText={t => setAmount(cleanDecimal(t))}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                    />
                    <View style={{ flex: 1 }}>
                      <DateField label={actionMode === 'pay' ? 'Payment date' : 'Recovery date'} value={date} onChange={setDate} required />
                    </View>
                  </FieldRow>
                  <ChoiceChips
                    label="Payment method"
                    options={STATEMENT_PAYMENT_METHOD_OPTIONS.map(m => ({ value: m.key as string, label: m.label as string }))}
                    value={paymentMethod}
                    onChange={setPaymentMethod}
                  />
                  <TextField label="Cashbook" value={cashbook} onChangeText={setCashbook} placeholder="e.g. Main Bank Account" />
                  <TextField label="Reference no." value={referenceNumber} onChangeText={setReferenceNumber} placeholder="Optional" />
                  <TextField label="Notes" value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
                </View>
              </Section>
            ) : null}
          </ScrollView>

          {actionMode ? (
            <ActionBar>
              <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => setActionMode(null)} />
              <Button title="Confirm" icon="checkmark" flex loading={submitting} onPress={submitAction} />
            </ActionBar>
          ) : canPay || canRecover ? (
            <ActionBar>
              {canPay ? (
                <Button title="Pay landlord" icon="cash-outline" flex onPress={() => openAction('pay', outstandingBalance)} />
              ) : null}
              {canRecover ? (
                <Button title="Record recovery" icon="arrow-undo-outline" flex onPress={() => openAction('recover', outstandingRecovery)} />
              ) : null}
            </ActionBar>
          ) : null}
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:   { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  formBody: { paddingVertical: space.md, gap: space.md },

  docRow:     { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 48 },
  docDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  docLabel:   { flex: 1, fontSize: 13.5, fontWeight: '600', color: color.text },

  historyRow:    { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10 },
  historyAmount: { fontSize: 14, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  historyMeta:   { fontSize: 12.5, color: color.textSecondary },
  historyNotes:  { fontSize: 12, color: color.textMuted, fontStyle: 'italic' },
});
