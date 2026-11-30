import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput,
  TouchableOpacity, ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { DateField } from '../../../../../components/ui/DateField';
import { fmtKES, fmtDate, fmtDateTime, apiError, cleanDecimal, todayISO } from '../../../../../utils/pmsFormat';
import { sharePdf, printPdf } from '../../../../../utils/pdfActions';
import { STATEMENT_STATUS_CFG, STATEMENT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/processedStatement';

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

const Row = ({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={[styles.rowValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
  </View>
);

type ActionMode = null | 'pay' | 'recover';

export default function ProcessedStatementDetailScreen() {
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
    if (amt <= 0) { Alert.alert('Required', 'Enter a valid amount.'); return; }
    const cap = actionMode === 'pay' ? outstandingBalance : outstandingRecovery;
    if (amt > cap + 0.009) {
      Alert.alert('Too much', `Amount cannot exceed the outstanding ${actionMode === 'pay' ? 'balance' : 'recovery'} of ${fmtKES(cap)}.`);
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
      Alert.alert('Success', data?.message || 'Recorded successfully.');
    } catch (err) {
      Alert.alert('Could not record this', apiError(err, 'Failed to record this action.'));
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
      Alert.alert('Could not open invoice', apiError(err, 'Failed to prepare the management fee invoice.'));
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
      Alert.alert('Could not open statement', apiError(err, 'Failed to prepare the statement PDF.'));
    } finally { setPdfBusy(null); }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Statement' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!statement) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Statement' }} />
        <ListErrorState message={error ?? 'Statement not found'} onRetry={() => load()} />
      </SafeAreaView>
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

  return (
    <>
      <Stack.Screen options={{ title: statement.landlord?.landlordName || 'Statement' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={Colors.primary} />}
        >
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.landlordName}>{statement.landlord?.landlordName || 'Unknown Landlord'}</Text>
                <Text style={styles.meta}>
                  {propName}{statement.periodStart ? ` · ${fmtDate(statement.periodStart)} – ${fmtDate(statement.periodEnd)}` : ''}
                </Text>
              </View>
              <View style={[styles.badge, { backgroundColor: sc.bg }]}>
                <Text style={[styles.badgeText, { color: sc.color }]}>{sc.label.toUpperCase()}</Text>
              </View>
            </View>

            {isNegative ? (
              <View style={styles.negativeBanner}>
                <Ionicons name="information-circle-outline" size={16} color={Colors.danger} />
                <Text style={styles.negativeBannerText}>
                  This is a negative statement — the landlord owes the company {fmtKES(outstandingRecovery)}.
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>FINANCIAL SUMMARY</Text>
            <Row label="Rent Invoiced" value={fmtKES(statement.totalRentInvoiced ?? 0)} />
            <Row label="Rent Received" value={fmtKES(statement.totalRentReceived ?? 0)} />
            {Number(statement.totalExpenses ?? 0) > 0.009 ? (
              <Row label="Expenses" value={`− ${fmtKES(statement.totalExpenses)}`} valueColor={Colors.danger} />
            ) : null}
            <Row
              label="Commission"
              value={`${fmtKES(statement.commissionAmount ?? 0)}${Number(statement.commissionPercentage ?? 0) > 0 ? ` (${statement.commissionPercentage}%)` : ''}`}
            />
            {Number(statement.commissionTaxAmount ?? 0) > 0.009 ? (
              <Row label="Commission Tax" value={fmtKES(statement.commissionTaxAmount)} />
            ) : null}
            <View style={styles.divider} />
            {isNegative ? (
              <>
                <Row label="Landlord Owes" value={fmtKES(statement.amountPayableByLandlordToManager ?? 0)} valueColor={Colors.danger} />
                <Row label="Recovered" value={fmtKES(statement.amountRecovered ?? 0)} valueColor={Colors.success} />
                <Row label="Recovery Balance" value={fmtKES(outstandingRecovery)} valueColor={outstandingRecovery > 0.009 ? Colors.danger : Colors.success} />
              </>
            ) : (
              <>
                <Row label="Net Amount Due" value={fmtKES(statement.netAmountDue ?? 0)} />
                <Row label="Amount Paid" value={fmtKES(statement.amountPaid ?? 0)} valueColor={Colors.success} />
                <Row label="Balance Due" value={fmtKES(outstandingBalance)} valueColor={outstandingBalance > 0.009 ? Colors.danger : Colors.success} />
              </>
            )}
          </View>

          {(statement.commissionGrossAmount ?? 0) > 0.009 || hasSourceStatement ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>DOCUMENTS</Text>
              {(statement.commissionGrossAmount ?? 0) > 0.009 ? (
                <View style={styles.pdfRow}>
                  <Text style={styles.pdfLabel}>Management Fee Invoice</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={styles.pdfBtn} onPress={() => shareManagementFeePdf('share')} disabled={!!pdfBusy}>
                      {pdfBusy === 'mf-share' ? <ActivityIndicator size="small" color={Colors.primary} /> : <Ionicons name="share-outline" size={16} color={Colors.primary} />}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.pdfBtn} onPress={() => shareManagementFeePdf('print')} disabled={!!pdfBusy}>
                      {pdfBusy === 'mf-print' ? <ActivityIndicator size="small" color={Colors.primary} /> : <Ionicons name="print-outline" size={16} color={Colors.primary} />}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}
              {hasSourceStatement ? (
                <View style={styles.pdfRow}>
                  <Text style={styles.pdfLabel}>Statement</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={styles.pdfBtn} onPress={() => shareStatementPdf('share')} disabled={!!pdfBusy}>
                      {pdfBusy === 'st-share' ? <ActivityIndicator size="small" color={Colors.primary} /> : <Ionicons name="share-outline" size={16} color={Colors.primary} />}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.pdfBtn} onPress={() => shareStatementPdf('print')} disabled={!!pdfBusy}>
                      {pdfBusy === 'st-print' ? <ActivityIndicator size="small" color={Colors.primary} /> : <Ionicons name="print-outline" size={16} color={Colors.primary} />}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {(statement.paymentHistory?.length || statement.recoveryHistory?.length) ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{isNegative ? 'RECOVERY HISTORY' : 'PAYMENT HISTORY'}</Text>
              {(isNegative ? statement.recoveryHistory : statement.paymentHistory)?.map((h, i) => (
                <View key={i} style={styles.historyRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.historyAmount}>{fmtKES(h.amount)}</Text>
                    <Text style={styles.historyMeta}>
                      {fmtDate(h.paymentDate)}{h.paymentMethod ? ` · ${h.paymentMethod}` : ''}{h.paymentReference ? ` · ${h.paymentReference}` : ''}
                    </Text>
                    {h.notes ? <Text style={styles.historyNotes}>{h.notes}</Text> : null}
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {(canPay || canRecover) && actionMode === null ? (
            <View style={styles.actionsRow}>
              {canPay ? (
                <TouchableOpacity style={styles.actionBtn} onPress={() => openAction('pay', outstandingBalance)}>
                  <Ionicons name="cash-outline" size={18} color={Colors.white} />
                  <Text style={styles.actionBtnText}>Pay Landlord</Text>
                </TouchableOpacity>
              ) : null}
              {canRecover ? (
                <TouchableOpacity style={[styles.actionBtn, { backgroundColor: Colors.danger }]} onPress={() => openAction('recover', outstandingRecovery)}>
                  <Ionicons name="arrow-undo-outline" size={18} color={Colors.white} />
                  <Text style={styles.actionBtnText}>Record Recovery</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {actionMode ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{actionMode === 'pay' ? 'PAY LANDLORD' : 'RECORD RECOVERY'}</Text>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Amount (KES)</Text>
                <TextInput
                  style={styles.input}
                  value={amount}
                  onChangeText={t => setAmount(cleanDecimal(t))}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={Colors.textMuted}
                />
              </View>
              <DateField label={actionMode === 'pay' ? 'PAYMENT DATE' : 'RECOVERY DATE'} value={date} onChange={setDate} required />
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Payment Method</Text>
                <View style={styles.methodGrid}>
                  {STATEMENT_PAYMENT_METHOD_OPTIONS.map(m => (
                    <TouchableOpacity
                      key={m.key}
                      style={[styles.methodChip, paymentMethod === m.key && styles.methodChipActive]}
                      onPress={() => setPaymentMethod(m.key)}
                    >
                      <Text style={[styles.methodChipTxt, paymentMethod === m.key && { color: Colors.white }]}>{m.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Cashbook</Text>
                <TextInput style={styles.input} value={cashbook} onChangeText={setCashbook} placeholder="e.g. Main Bank Account" placeholderTextColor={Colors.textMuted} />
              </View>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Reference No.</Text>
                <TextInput style={styles.input} value={referenceNumber} onChangeText={setReferenceNumber} placeholder="Optional" placeholderTextColor={Colors.textMuted} />
              </View>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Notes</Text>
                <TextInput style={[styles.input, styles.textarea]} value={notes} onChangeText={setNotes} placeholder="Optional" placeholderTextColor={Colors.textMuted} multiline numberOfLines={2} />
              </View>
              <View style={styles.formActions}>
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setActionMode(null)} disabled={submitting}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.submitBtn} onPress={submitAction} disabled={submitting}>
                  {submitting ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.submitBtnText}>Confirm</Text>}
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },

  heroCard: {
    backgroundColor: Colors.white, borderRadius: 18,
    borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 10,
  },
  heroTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  landlordName: { fontSize: 17, fontWeight: '800', color: Colors.text },
  meta:    { fontSize: 12, color: Colors.textMuted },
  badge:   { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  negativeBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.dangerLight, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  negativeBannerText: { flex: 1, fontSize: 12, color: Colors.danger, fontWeight: '600' },

  section: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 10,
  },
  sectionTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted },

  row:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  rowLabel: { fontSize: 13, color: Colors.textSecondary },
  rowValue: { fontSize: 13, fontWeight: '700', color: Colors.text },
  divider:  { height: 1, backgroundColor: Colors.borderLight, marginVertical: 4 },

  pdfRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pdfLabel: { fontSize: 13, fontWeight: '600', color: Colors.text },
  pdfBtn: {
    width: 36, height: 36, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white,
  },

  historyRow: {
    flexDirection: 'row', paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  historyAmount: { fontSize: 14, fontWeight: '800', color: Colors.text },
  historyMeta:   { fontSize: 11, color: Colors.textMuted },
  historyNotes:  { fontSize: 11, color: Colors.textMuted, fontStyle: 'italic' },

  actionsRow: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14,
  },
  actionBtnText: { color: Colors.white, fontSize: 14, fontWeight: '800' },

  fieldLabel: { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  input: {
    backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: Colors.text,
  },
  textarea: { minHeight: 60, paddingTop: 10 },

  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: Colors.white, borderWidth: 1.5, borderColor: Colors.border },
  methodChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  methodChipTxt: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },

  formActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 4 },
  cancelBtn:  { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  cancelBtnText: { fontSize: 13, fontWeight: '700', color: Colors.textMuted },
  submitBtn: { backgroundColor: Colors.primary, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, minWidth: 90, alignItems: 'center' },
  submitBtnText: { fontSize: 13, fontWeight: '700', color: Colors.white },
});
