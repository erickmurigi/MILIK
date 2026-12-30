import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Linking, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, Button, IconButton, Notice, ErrorState, TextField, FieldLabel, theme, tones,
} from '../../../../components/milik';
import { cleanDecimal, fmtDate, fmtDateTime, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import {
  JOB_FLOW, JOB_STATUS_STYLE, PAY_METHODS, PAY_METHOD_ICON, PAY_METHOD_LABEL, PAY_STATUS_STYLE,
  cwError, jobNet, jobStatusLabel, listOf, preferredCashbook, round2, toMsisdn,
  type Cashbook, type PayMethod,
} from '../../../../utils/carwash';
import { milikAlert } from '../../../../components/milik/dialog';
import { refreshSettings, useSettingsOnFocus, useSettingsVersion } from '../../../../utils/settingsSync';

type Job = {
  _id:             string;
  jobNumber?:      string;
  jobType?:        string;
  plateNumber?:    string;
  itemDescription?: string;
  vehicleType?:    string;
  serviceName?:    string;
  status:          string;
  paymentStatus?:  string;
  price:           number;
  discountAmount?: number;
  taxAmount?:      number;
  amountPaid?:     number;
  notes?:          string;
  createdAt:       string;
  customerName?:   string;
  phone?:          string;
  maskedMsisdn?:   string;
  assignedStaff?:  { _id?: string; name?: string }[];
  serviceLines?:   { service?: { name?: string } | null; serviceName?: string; vehicleType?: string; price?: number; isRewardLine?: boolean }[];
};

type Payment = {
  _id: string; amount: number; discountAmount?: number; method: string;
  reference?: string; paymentDate?: string; createdAt?: string;
};

type StkState =
  | { state: 'idle' }
  | { state: 'sending' }
  | { state: 'waiting'; phone: string }
  | { state: 'paid' | 'failed' | 'timeout' | 'untracked'; message: string };

const STK_POLL_MS = 3000;
const STK_POLL_TRIES = 30;   // 90 seconds, like the web
// Default cashbook for a method; with a single cashbook there is nothing to choose.
const pickCashbook = (list: Cashbook[], method: string, defs: Record<string, string>) =>
  preferredCashbook(list, method, defs) || (list.length === 1 ? list[0]._id : '');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Square selectable chip (payment method / cashbook). */
function Chip({ label, icon, active, onPress }: { label: string; icon?: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && styles.pressed]}
    >
      {icon ? <Ionicons name={icon as any} size={13} color={active ? theme.color.textInverse : theme.color.textSecondary} /> : null}
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export default function JobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const [job,        setJob]        = useState<Job | null>(null);
  const [payments,   setPayments]   = useState<Payment[] | null>(null);   // null = could not be loaded
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<{ message: string; notFound: boolean } | null>(null);
  const [warning,    setWarning]    = useState<string | null>(null);
  const [updating,   setUpdating]   = useState(false);

  // Payment form
  const [payMethod,  setPayMethod]  = useState<PayMethod>('cash');
  const [payAmount,  setPayAmount]  = useState('');
  const [payRef,     setPayRef]     = useState('');
  const [payPhone,   setPayPhone]   = useState('');
  const [cashbookId, setCashbookId] = useState('');
  const [paying,     setPaying]     = useState(false);
  const payLock = useRef(false);
  const [stk,        setStk]        = useState<StkState>({ state: 'idle' });
  const stkToken = useRef(0);

  // Cashbooks (every payment must be booked into one)
  const [cashbooks,   setCashbooks]   = useState<Cashbook[]>([]);
  const [defaults,    setDefaults]    = useState<Record<string, string>>({});
  const [cashbookErr, setCashbookErr] = useState<string | null>(null);
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const seq = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'silent') => {
    const my = ++seq.current;
    if (mode === 'refresh') setRefreshing(true); else if (mode === 'initial') setLoading(true);
    const [jobRes, payRes] = await Promise.allSettled([
      api.get(`/carwash/jobs/${id}`),
      api.get('/carwash/payments', { params: { job: id, limit: 100 } }),
    ]);
    if (my !== seq.current) return;
    if (jobRes.status === 'fulfilled') {
      const j = jobRes.value.data?.data ?? jobRes.value.data?.job;
      setJob(j ?? null);
      setError(j ? null : { message: 'Job not found.', notFound: true });
    } else {
      const notFound = (jobRes.reason as any)?.response?.status === 404;
      setError({ message: notFound ? 'Job not found.' : cwError(jobRes.reason, 'Could not load this job.'), notFound });
    }
    if (payRes.status === 'fulfilled') {
      setPayments(listOf<Payment>(payRes.value.data, 'payments'));
      setWarning(null);
    } else {
      setPayments(null);
      setWarning(cwError(payRes.reason, 'Could not load the payment history.'));
    }
    setLoading(false); setRefreshing(false);
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);
  useEffect(() => () => { stkToken.current += 1; seq.current += 1; }, []);   // stop polling / drop late responses on leave

  const loadCashbooks = useCallback(async () => {
    setCashbookErr(null);
    const [cbRes, setRes, brRes] = await Promise.allSettled([
      api.get('/chart-of-accounts', { params: { type: 'asset', moduleScope: 'carwash', search: 'Cashbooks' } }),
      api.get('/carwash/settings'),
      api.get('/carwash/branches/active'),
    ]);
    if (cbRes.status === 'rejected') {
      setCashbookErr(cwError(cbRes.reason, 'Could not load the cashbooks.'));
      return;
    }
    const all: Record<string, any>[] = Array.isArray(cbRes.value.data) ? cbRes.value.data : [];
    // The server only accepts posting accounts in a "Cashbooks" sub-group (same test as the web).
    const list: Cashbook[] = all
      .filter(a => !a.isHeader && a.isPosting !== false && /cashbook/i.test(String(a.subGroup || '')))
      .map(a => ({ _id: String(a._id), code: a.code, name: a.name, subGroup: a.subGroup }));
    setCashbooks(list);
    if (list.length === 0) setCashbookErr('No cashbook account is set up for Car Wash. Ask an administrator to add one in Chart of Accounts.');

    const company = setRes.status === 'fulfilled' ? (setRes.value.data?.data?.defaultCashbooks ?? {}) : {};
    const branch  = brRes.status  === 'fulfilled' ? (brRes.value.data?.data?.defaultCashbooks  ?? {}) : {};
    const defs: Record<string, string> = {};
    (['cash', 'mpesa', 'bank', 'card', 'other'] as const).forEach(m => {
      const b = branch[m]?._id || branch[m] || '';
      const c = company[m]?._id || company[m] || '';
      defs[m] = String(b || c || '');
    });
    setDefaults(defs);
  }, []);

  // the default cashbooks come from Car Wash settings (changed on the web): read again when they may have changed
  const cwVer = useSettingsVersion('carWash');
  useSettingsOnFocus('carWash');
  useEffect(() => { loadCashbooks(); }, [loadCashbooks, cwVer]);

  // Pick the default cashbook for the method whenever the list, the defaults or the method change
  // (a cashbook the cashier picked by hand is kept while it is still valid for the list).
  useEffect(() => {
    if (!cashbooks.length) return;
    setCashbookId(cur => (cur && cashbooks.some(c => c._id === cur) ? cur : pickCashbook(cashbooks, payMethod, defaultsRef.current)));
  }, [cashbooks, defaults, payMethod]);

  const chooseMethod = (m: PayMethod) => {
    setPayMethod(m);
    if (cashbooks.length) setCashbookId(cur => preferredCashbook(cashbooks, m, defaultsRef.current) || cur);   // follow the method's own default
    if (m !== 'mpesa') setStk(s => (s.state === 'waiting' || s.state === 'sending' ? s : { state: 'idle' }));
  };

  // ── Figures (paid includes any write-off, exactly like the server) ───────────
  const net = jobNet(job);
  const paidTotal = useMemo(() => {
    if (payments) return round2(payments.reduce((s, p) => s + Number(p.amount || 0) + Number(p.discountAmount || 0), 0));
    return round2(Number(job?.amountPaid ?? 0));
  }, [payments, job?.amountPaid]);
  const balance = Math.max(0, round2(net - paidTotal));

  // Pre-fill the amount with what is still owed, and the payer's phone with the job's number.
  useEffect(() => { setPayAmount(balance > 0 ? String(balance) : ''); }, [balance]);
  useEffect(() => { if (job?.phone) setPayPhone(p => p || job.phone || ''); }, [job?.phone]);

  const confirm = (title: string, message: string, okText: string, onOk: () => void, destructive = false) =>
    milikAlert(title, message, [
      { text: 'Back', style: 'cancel' },
      { text: okText, style: destructive ? 'destructive' : 'default', onPress: onOk },
    ]);

  // ── Status changes ──────────────────────────────────────────────────────────
  const setStatus = async (next: string) => {
    if (updating) return;
    setUpdating(true);
    try {
      await api.patch(`/carwash/jobs/${id}/status`, { status: next });
      await load('silent');
    } catch (err) {
      milikAlert('Could not update the job', cwError(err, 'Failed to update the status.'));
    } finally { setUpdating(false); }
  };

  const moveTo = (next: string) =>
    confirm('Update status', `Move this job to "${jobStatusLabel(next, job?.jobType)}"?`, 'Confirm', () => setStatus(next));

  const cancelJob = () =>
    confirm('Cancel job', 'Cancel this job? A cancelled job cannot be worked on or paid.', 'Cancel job', () => setStatus('cancelled'), true);

  // ── Payments ────────────────────────────────────────────────────────────────
  const amountNum = parseFloat(payAmount) || 0;

  const validatePayment = (): string | null => {
    if (amountNum <= 0)                    return 'Enter the amount received.';
    if (amountNum > balance + 0.009)       return `The amount is more than the balance of ${fmtKES(balance)}.`;
    if (!cashbookId)                       return 'Choose the cashbook this payment goes into.';
    if (payMethod === 'mpesa' && !payRef.trim()) return 'Enter the M-Pesa transaction code.';
    if (payMethod === 'mpesa' && payPhone.trim() && !toMsisdn(payPhone)) return 'The payer phone number is not valid (07XXXXXXXX).';
    return null;
  };

  const doRecord = async () => {
    if (payLock.current) return;
    payLock.current = true;
    setPaying(true);
    try {
      await api.post('/carwash/payments', {
        job:             id,
        amount:          amountNum,
        method:          payMethod,
        cashbookAccount: cashbookId,
        paymentDate:     todayISO(),
        reference:       payMethod === 'mpesa' ? payRef.trim().toUpperCase() : undefined,
        receivedFromPhone: payMethod === 'mpesa' && payPhone.trim() ? payPhone.trim() : undefined,
      });
      setPayRef('');
      await load('silent');
    } catch (err) {
      milikAlert('Payment not recorded', cwError(err, 'Could not record the payment.'));
    } finally { payLock.current = false; setPaying(false); }
  };

  const recordPayment = () => {
    if (payLock.current) return;
    const problem = validatePayment();
    if (problem) { milikAlert('Check the payment', problem); return; }
    const cb = cashbooks.find(c => c._id === cashbookId);
    confirm(
      'Record payment',
      `${fmtKES(amountNum)} received by ${PAY_METHOD_LABEL[payMethod]}${cb ? `\nInto: ${cb.code ? `${cb.code} - ` : ''}${cb.name}` : ''}${payMethod === 'mpesa' ? `\nCode: ${payRef.trim().toUpperCase()}` : ''}`,
      'Record',
      doRecord,
    );
  };

  const reversePayment = (p: Payment) =>
    confirm(
      'Reverse payment',
      `Delete the ${PAY_METHOD_LABEL[p.method] ?? p.method} payment of ${fmtKES(p.amount)}? The job goes back to unpaid/partial and any commission for it is cancelled. This cannot be undone.`,
      'Reverse',
      async () => {
        try {
          await api.delete(`/carwash/payments/${p._id}`);
          await load('silent');
        } catch (err) {
          milikAlert('Could not reverse the payment', cwError(err, 'Failed to reverse the payment.'));
        }
      },
      true,
    );

  // ── STK push: "sent" only means Safaricom accepted the request; the outcome arrives on the callback ──
  const watchStk = async (checkoutId: string, phone: string) => {
    const token = ++stkToken.current;
    for (let i = 0; i < STK_POLL_TRIES; i += 1) {
      await sleep(STK_POLL_MS);
      if (stkToken.current !== token) return;          // a newer push, or the screen closed
      try {
        const { data } = await api.get(`/carwash/payments/stk-status/${encodeURIComponent(checkoutId)}`);
        const out = data?.data ?? data;
        if (out?.state === 'paid') {
          setStk({ state: 'paid', message: 'M-Pesa payment received.' });
          load('silent');
          return;
        }
        if (out?.state === 'failed') {
          setStk({ state: 'failed', message: out.message || 'The M-Pesa request failed.' });
          return;
        }
      } catch { /* keep trying until the time is up */ }
    }
    if (stkToken.current === token) {
      setStk({ state: 'timeout', message: `No answer from M-Pesa yet. Ask the customer (${phone}) to check their phone, or send the prompt again.` });
    }
  };

  const sendStk = () => {
    if (stk.state === 'sending' || stk.state === 'waiting') return;
    const msisdn = toMsisdn(payPhone);
    if (!msisdn)          { milikAlert('Phone number needed', "Enter the customer's M-Pesa number (07XXXXXXXX)."); return; }
    if (amountNum <= 0)   { milikAlert('Amount needed', 'Enter the amount to request.'); return; }
    if (amountNum > balance + 0.009) { milikAlert('Check the amount', `The amount is more than the balance of ${fmtKES(balance)}.`); return; }
    confirm('Send M-Pesa prompt', `Ask ${payPhone.trim()} to pay ${fmtKES(Math.ceil(amountNum))} by M-Pesa?`, 'Send', async () => {
      setStk({ state: 'sending' });
      try {
        const { data } = await api.post('/carwash/payments/stk-push', { phone: msisdn, amount: amountNum, jobId: id });
        const checkoutId: string | undefined = data?.data?.CheckoutRequestID;
        if (!checkoutId) {
          setStk({ state: 'untracked', message: 'The request was sent but cannot be tracked from here. Check the M-Pesa screen in a minute.' });
          return;
        }
        setStk({ state: 'waiting', phone: payPhone.trim() });
        watchStk(checkoutId, payPhone.trim());
      } catch (err) {
        setStk({ state: 'failed', message: cwError(err, 'The M-Pesa request could not be sent.') });
      }
    });
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  if (loading) return <MilikLoader fullscreen />;
  if (!job) return (
    <>
      <Stack.Screen options={{ title: 'Job' }} />
      <Screen>
        <ErrorState
          message={error?.message ?? 'Job not found.'}
          onRetry={error?.notFound ? undefined : () => load('initial')}
        />
      </Screen>
    </>
  );

  const isCarpet    = job.jobType === 'carpet';
  const sc          = JOB_STATUS_STYLE[job.status] ?? JOB_STATUS_STYLE.cancelled;
  const ps          = PAY_STATUS_STYLE[job.paymentStatus ?? 'unpaid'] ?? PAY_STATUS_STYLE.unpaid;
  const isCancelled = job.status === 'cancelled';
  const isPaid      = job.paymentStatus === 'paid' || (net > 0 && balance <= 0.009);
  const isFinal     = job.status === 'paid' || (job.status === 'done' && job.paymentStatus === 'paid');
  const currentIdx  = job.status === 'paid' ? JOB_FLOW.length : JOB_FLOW.indexOf(job.status as any);
  const hasPayments = (payments?.length ?? 0) > 0 || paidTotal > 0;
  const canCancel   = !isCancelled && job.paymentStatus === 'unpaid' && !hasPayments;
  const title       = `${isCarpet ? 'Carpet' : (job.plateNumber || '—')}${job.jobNumber ? `  ·  #${job.jobNumber}` : ''}`;

  const lines = (job.serviceLines?.length
    ? job.serviceLines
    : [{ serviceName: job.serviceName, price: job.price, vehicleType: job.vehicleType }]
  ).map(s => ({
    name:   s.serviceName || (s as any).service?.name || '—',
    price:  Number(s.price ?? 0),
    reward: !!(s as any).isRewardLine,
  }));
  const linesTotal = round2(lines.reduce((sum, s) => sum + s.price, 0));
  const stkBusy = stk.state === 'sending' || stk.state === 'waiting';
  const phoneDisplay = job.phone || (job.maskedMsisdn ? 'Number hidden by M-Pesa' : '');
  const staff = (job.assignedStaff ?? []).map(s => s.name).filter(Boolean).join(', ');

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { refreshSettings(['carWash'], { force: true }); load('refresh'); }} tintColor={theme.color.primary} />}
          showsVerticalScrollIndicator={false}
        >
          {error ? <ErrorBanner message={error.message} onRetry={() => load('silent')} /> : null}
          {warning ? <ErrorBanner message={warning} onRetry={() => load('silent')} /> : null}

          <SummaryHeader
            overline={job.jobNumber ? `Job #${job.jobNumber}` : undefined}
            title={isCarpet ? (job.itemDescription || 'Carpet') : (job.plateNumber || '—')}
            subtitle={[!isCarpet ? job.vehicleType : null, job.customerName].filter(Boolean).join(' · ') || undefined}
            status={jobStatusLabel(job.status, job.jobType)}
            statusTone={sc.tone}
            amount={fmtKES(net)}
            amountCaption={isCancelled ? undefined : balance > 0 ? `${ps.label} · balance ${fmtKES(balance)}` : 'Fully paid'}
            meta={[
              { icon: 'time-outline', text: fmtDateTime(job.createdAt) },
              { icon: 'person-outline', text: staff || null },
            ]}
          />

          {phoneDisplay || job.notes ? (
            <Section title="Customer">
              {phoneDisplay ? (
                <KeyValue
                  label="Phone"
                  value={phoneDisplay}
                  onPress={job.phone ? () => { Linking.openURL(`tel:${job.phone}`).catch(() => {}); } : undefined}
                  last={!job.notes}
                />
              ) : null}
              {job.notes ? <Text style={styles.notes}>{job.notes}</Text> : null}
            </Section>
          ) : null}

          {/* ── Progress ── */}
          {!isCancelled ? (
            <Section title="Progress">
              {updating ? (
                <ActivityIndicator color={theme.color.primary} style={{ paddingVertical: space.lg }} />
              ) : (
                <View style={styles.stepWrap}>
                  <View style={styles.stepper}>
                    {JOB_FLOW.map((st, i) => {
                      const isPast = i < currentIdx;
                      const isCurr = i === currentIdx;
                      return (
                        <View key={st} style={styles.stepCol}>
                          {i > 0 ? <View style={[styles.stepLineL, (isPast || isCurr) && styles.stepLineOn]} /> : null}
                          {i < JOB_FLOW.length - 1 ? <View style={[styles.stepLineR, isPast && styles.stepLineOn]} /> : null}
                          <Pressable
                            style={[styles.stepCircle, isPast && styles.stepPast, isCurr && styles.stepCurr]}
                            onPress={() => moveTo(st)}
                            disabled={isCurr || isFinal}
                            hitSlop={8}
                            accessibilityLabel={`Move to ${jobStatusLabel(st, job.jobType)}`}
                          >
                            {isPast ? <Ionicons name="checkmark" size={14} color={theme.color.textInverse} /> : null}
                            {isCurr ? <View style={styles.stepDot} /> : null}
                          </Pressable>
                          <Text style={[styles.stepLbl, isCurr && styles.stepLblCurr]} numberOfLines={1}>
                            {jobStatusLabel(st, job.jobType)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                  <Text style={styles.hint}>
                    {isFinal ? 'Done and fully paid. The status is final.' : 'Tap a step to move the job there.'}
                  </Text>
                </View>
              )}
            </Section>
          ) : null}

          {/* ── Financials ── */}
          <Section title="Amounts">
            {Number(job.discountAmount) > 0 ? <KeyValue label="Price" value={fmtKES(job.price)} /> : null}
            {Number(job.discountAmount) > 0 ? <KeyValue label="Discount" value={`− ${fmtKES(job.discountAmount)}`} /> : null}
            <KeyValue label="Total" value={fmtKES(net)} strong />
            {Number(job.taxAmount) > 0 ? <KeyValue label="Includes VAT" value={fmtKES(job.taxAmount)} /> : null}
            <KeyValue label="Paid" value={fmtKES(paidTotal)} tone={paidTotal > 0 ? 'success' : undefined} />
            <KeyValue
              label="Balance"
              value={isCancelled ? '—' : balance > 0 ? fmtKES(balance) : 'Paid'}
              tone={isCancelled ? undefined : balance > 0 ? 'danger' : 'success'}
              strong
              last
            />
          </Section>

          {/* ── Services ── */}
          {lines.length > 0 ? (
            <Section title={`Services · ${lines.length}`}>
              {lines.map((sv, i) => (
                <KeyValue
                  key={i}
                  label={`${sv.name}${sv.reward ? ' (loyalty reward)' : ''}`}
                  value={fmtKES(sv.price)}
                  last={i === lines.length - 1 && lines.length === 1}
                />
              ))}
              {lines.length > 1 ? <KeyValue label="Total" value={fmtKES(linesTotal)} strong last /> : null}
            </Section>
          ) : null}

          {/* ── Payment history ── */}
          {payments && payments.length > 0 ? (
            <Section title={`Payments · ${payments.length}`}>
              {payments.map((p, i) => (
                <View key={p._id} style={[styles.payRow, i < payments.length - 1 && styles.divider]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.payMethod} numberOfLines={1}>
                      {PAY_METHOD_LABEL[p.method] ?? p.method}{p.reference ? <Text style={styles.payRef}>{`  ·  ${p.reference}`}</Text> : null}
                    </Text>
                    <Text style={styles.payMeta} numberOfLines={1}>
                      {fmtDate(p.paymentDate || p.createdAt)}{Number(p.discountAmount) > 0 ? ` · + write-off ${fmtKES(p.discountAmount)}` : ''}
                    </Text>
                  </View>
                  <Text style={styles.payAmt}>{fmtKES(p.amount)}</Text>
                  <IconButton icon="arrow-undo-outline" tone="danger" label="Reverse payment" onPress={() => reversePayment(p)} />
                </View>
              ))}
            </Section>
          ) : null}

          {/* ── Record payment ── */}
          {!isPaid && !isCancelled ? (
            <Section title="Record payment">
              <View style={styles.form}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
                  {PAY_METHODS.map(m => (
                    <Chip key={m} label={PAY_METHOD_LABEL[m]} icon={PAY_METHOD_ICON[m]} active={payMethod === m} onPress={() => chooseMethod(m)} />
                  ))}
                </ScrollView>

                <View style={styles.amountRow}>
                  <TextField
                    label="Amount"
                    required
                    prefix="KES"
                    placeholder="0.00"
                    value={payAmount}
                    onChangeText={t => setPayAmount(cleanDecimal(t))}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    hint={`Balance ${fmtKES(balance)}`}
                    style={styles.amountInput}
                  />
                  {balance > 0 ? (
                    <Button title="Full" variant="outline" style={styles.fullBtn} onPress={() => setPayAmount(String(balance))} />
                  ) : null}
                </View>

                <View style={{ gap: 6 }}>
                  <FieldLabel label="Paid into" required />
                  {cashbooks.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
                      {cashbooks.map(c => (
                        <Chip key={c._id} label={`${c.code ? `${c.code} · ` : ''}${c.name}`} active={cashbookId === c._id} onPress={() => setCashbookId(c._id)} />
                      ))}
                    </ScrollView>
                  ) : cashbookErr ? (
                    <Pressable onPress={loadCashbooks} accessibilityRole="button">
                      <Notice tone="danger" text={`${cashbookErr} Tap to retry.`} />
                    </Pressable>
                  ) : (
                    <ActivityIndicator size="small" color={theme.color.primary} style={{ alignSelf: 'flex-start' }} />
                  )}
                </View>

                {payMethod === 'mpesa' ? (
                  <>
                    <TextField
                      label="M-Pesa code"
                      required
                      placeholder="e.g. QFT4ABC123"
                      value={payRef}
                      onChangeText={t => setPayRef(t.toUpperCase().replace(/\s/g, ''))}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      maxLength={20}
                    />
                    <TextField
                      label="Payer's phone"
                      hint="For the receipt SMS and the M-Pesa prompt"
                      placeholder="07XX XXX XXX"
                      value={payPhone}
                      onChangeText={setPayPhone}
                      keyboardType="phone-pad"
                    />

                    <Button
                      title={stk.state === 'sending' ? 'Sending…' : stk.state === 'waiting' ? 'Waiting for the customer…' : 'Send M-Pesa prompt'}
                      icon="phone-portrait-outline"
                      variant="outline"
                      loading={stk.state === 'sending'}
                      disabled={stkBusy}
                      onPress={sendStk}
                    />
                    {stk.state === 'waiting' ? (
                      <Notice tone="accent" icon="hourglass-outline" text={`Prompt sent to ${stk.phone}. Waiting for the customer to enter their PIN. This can take up to 90 seconds.`} />
                    ) : null}
                    {stk.state === 'paid' ? <Notice tone="success" icon="checkmark-circle-outline" text={stk.message} /> : null}
                    {stk.state === 'failed' || stk.state === 'timeout' || stk.state === 'untracked' ? (
                      <Notice tone="danger" text={stk.message} />
                    ) : null}
                    <Text style={styles.hint}>
                      A prompt is not a payment until the customer pays; then it is recorded automatically. Use the code above only for money already received.
                    </Text>
                  </>
                ) : null}

                <Button
                  title={`Record ${amountNum > 0 ? fmtKES(amountNum) : 'payment'}`}
                  icon="checkmark-circle-outline"
                  loading={paying}
                  disabled={paying || !cashbookId}
                  onPress={recordPayment}
                />
              </View>
            </Section>
          ) : null}

          {canCancel ? (
            <Button title="Cancel job" icon="close-circle-outline" variant="danger" disabled={updating} onPress={cancelJob} />
          ) : null}
        </ScrollView>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space, radius } = theme;
const STEP = 26;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl + space.lg },
  pressed: { backgroundColor: color.pressed },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  hint:    { fontSize: 12, color: color.textMuted, lineHeight: 17 },
  notes:   { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md },

  /* Progress stepper */
  stepWrap:    { paddingVertical: space.md, gap: space.md, alignItems: 'center' },
  stepper:     { flexDirection: 'row', width: '100%' },
  stepCol:     { flex: 1, alignItems: 'center' },
  stepLineL:   { position: 'absolute', left: 0, right: '50%', top: STEP / 2 - 1, height: 2, backgroundColor: color.border },
  stepLineR:   { position: 'absolute', left: '50%', right: 0, top: STEP / 2 - 1, height: 2, backgroundColor: color.border },
  stepLineOn:  { backgroundColor: color.primary },
  stepCircle:  { width: STEP, height: STEP, borderRadius: STEP / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: tones.neutral.border, backgroundColor: color.surface },
  stepPast:    { backgroundColor: color.primary, borderColor: color.primary },
  stepCurr:    { backgroundColor: color.accent, borderColor: color.accent },
  stepDot:     { width: 8, height: 8, borderRadius: 4, backgroundColor: color.textInverse },
  stepLbl:     { fontSize: 10.5, fontWeight: '600', color: color.textMuted, marginTop: 6, textAlign: 'center' },
  stepLblCurr: { color: color.text, fontWeight: '800' },

  /* Payments */
  payRow:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 10 },
  payMethod: { fontSize: 14, fontWeight: '600', color: color.text },
  payRef:    { fontSize: 12, fontWeight: '500', color: color.textMuted },
  payMeta:   { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  payAmt:    { fontSize: 14, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  form:        { paddingVertical: space.md, gap: space.md },
  chips:       { gap: space.sm, paddingVertical: 2 },
  chip:        { flexDirection: 'row', alignItems: 'center', gap: 5, height: 34, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:  { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:     { fontSize: 12.5, fontWeight: '700', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse },
  amountRow:   { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  amountInput: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  fullBtn:     { marginTop: 23 },
});
