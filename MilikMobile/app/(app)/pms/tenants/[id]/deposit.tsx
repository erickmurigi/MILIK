// Move-out deposit settlement — the mobile twin of MilikClient/src/pages/Tenants/DepositSettlementModal.jsx.
// Every posting goes through the flow that already owns it, in the same order as the web:
//   move-out charges / forfeit       <- OTHER_CHARGE invoices (on the landlord statement only when the landlord keeps it)
//   open charges + move-out charges  <- one "deposit_applied" receipt (server routes it by who holds the deposit)
//   cash back to the tenant          <- a tenant-linked deposit_refund voucher, paid on the spot
//   landlord refunded tenant himself <- a memo on the tenant (no cash on the manager's books)
// Each step is a complete transaction, so a failure part-way leaves a consistent ledger and the
// reloaded screen shows what is left.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform, TextInput } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../../services/api';
import { getAccountChoices } from '../../../../../services/lookups';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import { DateField } from '../../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../../components/ui/Dropdown';
import {
  Screen, Section, TextField, FieldLabel, Button, IconButton, Notice, ErrorState, StatStrip, theme, tones,
} from '../../../../../components/milik';
import { milikAlert } from '../../../../../components/milik/dialog';
import { apiError, cleanDecimal, fmtDate, fmtKES, fmtMoney, todayISO } from '../../../../../utils/pmsFormat';
import { rowsOf } from '../../../../../utils/pmsBilling';
import { hasCompanyPermission } from '../../../../../utils/permissions';
import { useTerms } from '../../../../../utils/terms';
import type { RootState } from '../../../../../redux/store';

type Owner = 'landlord' | 'propertyManager';
type RefundMode = 'voucher' | 'landlord_direct';
type Method = 'mobile_money' | 'bank_transfer' | 'cheque' | 'cash';

type Settlement = {
  tenant: {
    _id: string; name: string; tenantCode?: string; phone?: string;
    unit?: { _id: string; unitNumber?: string } | null;
    property?: { _id: string; propertyName?: string } | null;
  };
  depositHeldBy: string;
  forfeitTo?: Owner;
  forfeitToSource?: 'tenant' | 'property';
  position: { collected: number; applied: number; refunded: number; landlordRefunded: number; available: number };
  unbilledPeriods?: { label: string; rent: number }[];
  applications: { _id: string; receiptNumber?: string; amount: number; date?: string }[];
  refunds: { _id: string; voucherNo?: string; amount: number; date?: string; status?: string }[];
  landlordRefunds: { _id: string; amount: number; date?: string; reference?: string; reversedAt?: string | null }[];
};

type OpenItem = {
  _id: string; invoiceNumber: string; date?: string; description: string;
  typeKey: string; typeLabel: string; outstanding: number;
};

type Charge = { key: number; description: string; amount: string; owner: Owner };
type Step = { id: string; label: string; state: 'pending' | 'running' | 'done' | 'failed'; detail?: string };

const round2 = (v: unknown) => Math.round(Number(v || 0) * 100) / 100;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const ownerLabel = (o: Owner) => (o === 'propertyManager' ? 'Manager' : 'Landlord');

const METHODS: readonly { value: Method; label: string }[] = [
  { value: 'mobile_money', label: 'M-Pesa' },
  { value: 'bank_transfer', label: 'Bank' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
];
const OWNERS: readonly { value: Owner; label: string }[] = [
  { value: 'landlord', label: 'Landlord' },
  { value: 'propertyManager', label: 'Manager' },
];

// Same test the web uses (utils/cashbookUtils isCashbookAccount).
const CASHBOOK_RE = /cash|bank|m-?pesa|mobile money|wallet|petty|till|collection/i;
const isCashbookAccount = (a: Record<string, any>) =>
  !!a && String(a?.type || '').toLowerCase() === 'asset' &&
  !a.isHeader && a.isPosting !== false && !a.isControl &&
  CASHBOOK_RE.test(`${a?.name || ''} ${a?.group || ''} ${a?.subGroup || ''}`);
const accountCode = (a: Record<string, any>) => String(a?.code || a?.accountCode || '');

const chargeTypeOf = (inv: Record<string, any>) => {
  const category = String(inv?.category || '').toUpperCase();
  if (String(inv?.noteType || '').toUpperCase() === 'DEBIT_NOTE' || category === 'DEBIT_NOTE') return { key: 'other', label: 'Debit Note' };
  if (category === 'UTILITY_CHARGE') return { key: 'utility', label: inv?.metadata?.utilityType || 'Utility' };
  if (category === 'LATE_PENALTY_CHARGE') return { key: 'late_fee', label: 'Late Penalty' };
  if (category === 'OTHER_CHARGE') return { key: 'other', label: 'Other Charge' };
  return { key: 'rent', label: 'Rent' };
};

const outstandingOf = (inv: Record<string, any>) => {
  const billed = num(inv?.netAmount ?? inv?.adjustedAmount ?? inv?.amount);
  const paid = Math.min(billed, Math.max(0, num(inv?.appliedAmount)));
  return round2(Math.max(0, num(inv?.outstanding ?? billed - paid)));
};

// Oldest charge first, never more than the deposit left or the charge's own balance
const suggestApplications = (items: OpenItem[], available: number) => {
  let remaining = round2(available);
  const next: Record<string, string> = {};
  items.forEach((item) => {
    const apply = round2(Math.min(item.outstanding, Math.max(0, remaining)));
    next[item._id] = apply > 0 ? String(apply) : '';
    remaining = round2(remaining - apply);
  });
  return next;
};

let chargeKey = 0;
const newCharge = (owner: Owner): Charge => ({ key: ++chargeKey, description: '', amount: '', owner });

/** Compact single-choice chips (same look as the receipt form's). */
function Chips<K extends string>({ options, value, onChange }: {
  options: readonly { value: K; label: string }[]; value: K; onChange: (v: K) => void;
}) {
  return (
    <View style={chip.row}>
      {options.map((o) => {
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
  );
}

/** Square tick box. */
function Tick({ on }: { on: boolean }) {
  return (
    <View style={[styles.tick, on && styles.tickOn]}>
      {on ? <Ionicons name="checkmark" size={12} color="#fff" /> : null}
    </View>
  );
}

/** Small text link for a section header. */
function HeadLink({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable hitSlop={8} onPress={onPress} accessibilityRole="button">
      <Text style={styles.headLink}>{title}</Text>
    </Pressable>
  );
}

export default function DepositSettlementScreen() {
  const T = useTerms();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const businessId = company?._id;
  const canRefund = hasCompanyPermission(user, company, 'deposits', 'refund', 'propertyManagement');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [openItems, setOpenItems] = useState<OpenItem[]>([]);
  const [unpaidDepositInvoices, setUnpaidDepositInvoices] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Record<string, any>[]>([]);

  const [applications, setApplications] = useState<Record<string, string>>({});
  const [charges, setCharges] = useState<Charge[]>([]);
  const [forfeit, setForfeit] = useState<{ enabled: boolean; owner: Owner }>({ enabled: false, owner: 'landlord' });
  const [mode, setMode] = useState<RefundMode>('voucher');
  const [refundAmount, setRefundAmount] = useState('');
  const [cashbookId, setCashbookId] = useState('');
  const [cashbookOpen, setCashbookOpen] = useState(false);
  const [method, setMethod] = useState<Method>('mobile_money');
  const [reference, setReference] = useState('');
  const [refundDate, setRefundDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [waiveUnbilled, setWaiveUnbilled] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [posting, setPosting] = useState(false);
  const postingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [posRes, invRes, chart] = await Promise.all([
        api.get(`/tenants/${id}/deposit-settlement`),
        api.get('/tenant-invoices', { params: { tenant: id, business: businessId, includeSnapshots: '1' } }),
        getAccountChoices().catch(() => [] as Record<string, any>[]),
      ]);
      const position: Settlement = posRes.data?.data;
      const live = rowsOf<Record<string, any>>(invRes.data).filter(
        (inv) => !['cancelled', 'reversed'].includes(String(inv?.status || '').toLowerCase()) && outstandingOf(inv) > 0.009,
      );
      const time = (r: Record<string, any>) => new Date(r.invoiceDate || r.createdAt || 0).getTime();
      const items: OpenItem[] = live
        .filter((inv) => String(inv.category || '').toUpperCase() !== 'DEPOSIT_CHARGE')
        .sort((a, b) => time(a) - time(b))
        .map((inv) => {
          const type = chargeTypeOf(inv);
          return {
            _id: String(inv._id),
            invoiceNumber: inv.invoiceNumber || inv.noteNumber || '',
            date: inv.invoiceDate || inv.noteDate || inv.createdAt,
            description: String(inv.description || '').trim() || `${type.label} — ${fmtDate(inv.invoiceDate)}`,
            typeKey: type.key,
            typeLabel: type.label,
            outstanding: outstandingOf(inv),
          };
        });

      setSettlement(position);
      setOpenItems(items);
      setUnpaidDepositInvoices(
        live.filter((inv) => String(inv.category || '').toUpperCase() === 'DEPOSIT_CHARGE').map((inv) => String(inv.invoiceNumber || '')),
      );
      setAccounts(Array.isArray(chart) ? chart : []);
      setApplications(suggestApplications(items, position?.position?.available || 0));
      setCharges([]);
      setWaiveUnbilled(false);
      setForfeit({ enabled: false, owner: position?.forfeitTo || 'landlord' });
      setMode(position?.depositHeldBy === 'Landlord' ? 'landlord_direct' : 'voucher');
      setRefundAmount('');
      setReference('');
      setNotes('');
      setLoadError(null);
    } catch (err) {
      setLoadError(apiError(err, 'Failed to load the deposit settlement.'));
    } finally {
      setLoading(false);
    }
  }, [id, businessId]);

  useEffect(() => { load(); }, [load]);

  const cashbooks = useMemo<DropdownItem[]>(
    () => accounts.filter(isCashbookAccount).map((a) => ({ _id: String(a._id), label: String(a.name || ''), sublabel: accountCode(a) })),
    [accounts],
  );
  // The first cashbook until the user picks one (the web's default too)
  const cashbook = cashbooks.find((c) => c._id === cashbookId) ?? cashbooks[0];
  const incomeAccountId = useCallback(
    (owner: Owner) => String(accounts.find((a) => accountCode(a) === (owner === 'propertyManager' ? '4200' : '4300'))?._id || ''),
    [accounts],
  );

  const holder = settlement?.depositHeldBy || 'Management Company';
  const landlordHeld = holder === 'Landlord';
  const available = round2(settlement?.position?.available || 0);

  const totals = useMemo(() => {
    const applied = round2(openItems.reduce((sum, item) => sum + Math.min(item.outstanding, num(applications[item._id])), 0));
    const charged = round2(charges.reduce((sum, row) => sum + num(row.amount), 0));
    const beforeForfeit = round2(available - applied - charged);
    const forfeited = forfeit.enabled ? Math.max(0, beforeForfeit) : 0;
    const refundable = round2(Math.max(0, beforeForfeit - forfeited));
    const refunded = forfeit.enabled ? 0 : round2(Math.min(refundable, refundAmount === '' ? refundable : num(refundAmount)));
    const leftHeld = round2(beforeForfeit - forfeited - refunded);
    const owedAfter = round2(openItems.reduce((sum, item) => sum + item.outstanding, 0) - applied);
    return { applied, charged, forfeited, refundable, refunded, leftHeld, owedAfter };
  }, [openItems, applications, charges, available, forfeit.enabled, refundAmount]);

  const overDrawn = totals.applied + totals.charged > available + 0.009;
  const unbilledPeriods = useMemo(() => settlement?.unbilledPeriods || [], [settlement]);
  const unbilledRent = useMemo(() => round2(unbilledPeriods.reduce((s, r) => s + num(r.rent), 0)), [unbilledPeriods]);
  const blockedByUnbilled = unbilledPeriods.length > 0 && !waiveUnbilled;
  const nothingToDo = totals.applied <= 0 && totals.charged <= 0 && totals.forfeited <= 0 && totals.refunded <= 0;

  const history = useMemo(() => {
    if (!settlement) return [];
    type H = { key: string; date?: string; label: string; ref?: string; amount: number; muted?: boolean; reverseId?: string | null };
    const rows: H[] = [
      ...(settlement.applications || []).map((r) => ({ key: `a${r._id}`, date: r.date, label: 'Applied to charges', ref: r.receiptNumber, amount: r.amount })),
      ...(settlement.refunds || []).map((r) => ({
        key: `r${r._id}`, date: r.date, label: r.status === 'reversed' ? 'Refund (reversed)' : 'Refunded to tenant',
        ref: r.voucherNo, amount: r.amount, muted: r.status === 'reversed',
      })),
      ...(settlement.landlordRefunds || []).map((r) => ({
        key: `l${r._id}`, date: r.date, label: r.reversedAt ? 'Landlord refund (reversed)' : 'Refunded by landlord',
        ref: r.reference || '—', amount: r.amount, muted: Boolean(r.reversedAt), reverseId: r.reversedAt ? null : r._id,
      })),
    ];
    return rows.sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime());
  }, [settlement]);

  const setCharge = (key: number, field: keyof Charge, value: string) =>
    setCharges((prev) => prev.map((row) => (row.key === key ? { ...row, [field]: value } : row)));

  const runPost = async () => {
    if (!settlement || postingRef.current) return;
    const tenant = settlement.tenant;
    const today = todayISO();
    const chargeRows = [
      ...charges.filter((row) => num(row.amount) > 0).map((row) => ({ ...row, description: row.description.trim(), amount: round2(row.amount) })),
      ...(totals.forfeited > 0 ? [{ key: -1, description: 'Security deposit forfeited', amount: totals.forfeited, owner: forfeit.owner }] : []),
    ];
    const plan: Step[] = [];
    if (chargeRows.length) plan.push({ id: 'charges', label: `Raise ${chargeRows.length} move-out charge${chargeRows.length > 1 ? 's' : ''}`, state: 'pending' });
    if (totals.applied + chargeRows.reduce((s, r) => s + r.amount, 0) > 0) plan.push({ id: 'apply', label: 'Apply deposit to charges', state: 'pending' });
    if (totals.refunded > 0) plan.push({ id: 'refund', label: mode === 'landlord_direct' ? "Record landlord's direct refund" : `Pay refund of ${fmtKES(totals.refunded)}`, state: 'pending' });

    postingRef.current = true;
    setPosting(true);
    setSteps(plan);
    const mark = (sid: string, state: Step['state'], detail = '') =>
      setSteps((prev) => prev.map((s) => (s.id === sid ? { ...s, state, detail } : s)));

    let current: string | null = null;
    try {
      const allocations = openItems
        .map((item) => ({ invoiceId: item._id, appliedAmount: round2(Math.min(item.outstanding, num(applications[item._id]))), typeKey: item.typeKey }))
        .filter((row) => row.appliedAmount > 0);

      if (chargeRows.length) {
        current = 'charges';
        mark(current, 'running');
        for (const row of chargeRows) {
          const keptByLandlord = row.owner !== 'propertyManager';
          const { data: created } = await api.post('/tenant-invoices', {
            business: businessId,
            tenant: tenant._id,
            unit: tenant.unit?._id,
            property: tenant.property?._id,
            category: 'OTHER_CHARGE',
            amount: row.amount,
            description: row.description,
            invoiceDate: today,
            dueDate: today,
            chartAccountId: incomeAccountId(row.owner) || null,
            metadata: { depositSettlement: true, moveOutCharge: true, chargeOwner: row.owner, includeInLandlordStatement: keptByLandlord, includeInCategoryTotals: keptByLandlord },
          });
          const invoiceId = created?._id || created?.data?._id || created?.invoice?._id;
          if (!invoiceId) throw new Error(`Charge "${row.description}" was created without an id.`);
          allocations.push({ invoiceId: String(invoiceId), appliedAmount: row.amount, typeKey: 'other' });
        }
        mark(current, 'done');
      }

      if (allocations.length) {
        current = 'apply';
        mark(current, 'running');
        const amount = round2(allocations.reduce((sum, row) => sum + row.appliedAmount, 0));
        const byType = allocations.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.typeKey]: (acc[row.typeKey] || 0) + row.appliedAmount }), {});
        const paymentType = Object.entries(byType).sort((a, b) => b[1] - a[1])[0][0];
        const [y, m] = today.split('-');
        const { data: receipt } = await api.post('/rent-payments', {
          business: businessId,
          tenant: tenant._id,
          unit: tenant.unit?._id,
          amount,
          paymentType,
          paymentMethod: 'deposit_applied',
          cashbook: '',
          paymentDate: today,
          dueDate: `${y}-${m}-01`,
          description: 'Deposit applied at move-out',
          ledgerType: 'receipts',
          month: Number(m),
          year: Number(y),
          allocations: allocations.map(({ invoiceId, appliedAmount }) => ({ invoiceId, appliedAmount })),
          allocationMode: 'manual',
          isConfirmed: true,
        });
        mark(current, 'done', receipt?.receiptNumber || receipt?.data?.receiptNumber || '');
      }

      if (totals.refunded > 0) {
        current = 'refund';
        mark(current, 'running');
        if (mode === 'landlord_direct') {
          await api.post(`/tenants/${tenant._id}/deposit-settlement/landlord-refunds`, {
            amount: totals.refunded, date: refundDate, reference, notes, waiveUnbilledRent: waiveUnbilled,
          });
          mark(current, 'done');
        } else {
          const { data: voucher } = await api.post('/payment-vouchers', {
            business: businessId,
            category: 'deposit_refund',
            tenant: tenant._id,
            amount: totals.refunded,
            status: 'paid',
            dueDate: refundDate,
            paidDate: refundDate,
            settlementAccount: cashbook?._id,
            paymentMethod: method,
            reference: reference.trim(),
            payeeName: tenant.name,
            payeeBank: method === 'mobile_money' && tenant.phone ? { mobileNumber: tenant.phone } : undefined,
            waiveUnbilledRent: waiveUnbilled,
            narration: notes.trim() || `Deposit refund — ${tenant.name}${tenant.unit?.unitNumber ? ` (${tenant.unit.unitNumber})` : ''}`,
          });
          mark(current, 'done', voucher?.voucherNo || voucher?.data?.voucherNo || '');
        }
      }

      milikAlert('Deposit settled', 'Every step was posted.');
      await load();
    } catch (err) {
      const message = apiError(err, (err as Error)?.message || 'Settlement step failed.');
      if (current) mark(current, 'failed', message);
      milikAlert('Settlement stopped', `${message} Steps already posted stay posted — the screen now shows what is left.`);
      await load();
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };

  const post = () => {
    if (blockedByUnbilled) { milikAlert('Unbilled rent', 'Bill the unbilled rent periods first, or confirm they are not owed.'); return; }
    if (overDrawn) { milikAlert('Too much applied', `Charges and arrears exceed the ${fmtKES(available)} deposit held. Reduce the amounts applied.`); return; }
    if (charges.some((row) => num(row.amount) > 0 && !row.description.trim())) { milikAlert('Describe each charge', 'Describe each move-out charge.'); return; }
    if (totals.refunded > 0 && mode === 'voucher' && !cashbook) { milikAlert('Paid from', 'Choose the cash or bank account the refund is paid from.'); return; }
    if (totals.refunded > 0 && !canRefund) { milikAlert('No permission', 'You do not have permission to refund deposits.'); return; }

    const lines = [
      totals.applied > 0 ? `Apply ${fmtKES(totals.applied)} to arrears` : null,
      totals.charged > 0 ? `Charge ${fmtKES(totals.charged)} for move-out` : null,
      totals.forfeited > 0 ? `Forfeit ${fmtKES(totals.forfeited)} to ${ownerLabel(forfeit.owner)}` : null,
      totals.refunded > 0 ? `${mode === 'landlord_direct' ? 'Record landlord refund of' : 'Refund'} ${fmtKES(totals.refunded)}` : null,
      totals.leftHeld > 0.009 ? `${fmtKES(totals.leftHeld)} stays held` : null,
    ].filter(Boolean).join('\n');
    milikAlert('Post settlement?', lines, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post', onPress: () => { runPost(); } },
    ]);
  };

  const reverseLandlordRefund = (entryId: string, amount: number) => {
    if (!settlement) return;
    milikAlert('Reverse landlord refund?', `The ${fmtKES(amount)} refund record is reversed and the deposit counts as held again.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reverse',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.post(`/tenants/${settlement.tenant._id}/deposit-settlement/landlord-refunds/${entryId}/reverse`);
            milikAlert('Reversed', 'Landlord refund record reversed.');
            await load();
          } catch (err) {
            milikAlert('Not reversed', apiError(err, 'Failed to reverse the landlord refund record.'));
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Settle Deposit' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!settlement) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Settle Deposit' }} />
        <ErrorState message={loadError ?? 'Deposit settlement not found'} onRetry={() => { setLoading(true); load(); }} />
      </Screen>
    );
  }

  const tenant = settlement.tenant;
  const pos = settlement.position;
  const left = Math.max(0, available - totals.applied - totals.charged);
  const refundShown = refundAmount === '' ? String(totals.refundable) : refundAmount;

  return (
    <>
      <Stack.Screen options={{ title: 'Settle Deposit' }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.head}>
              <Text style={styles.headName} numberOfLines={1}>{tenant.name}</Text>
              <Text style={styles.headSub} numberOfLines={1}>
                {[tenant.tenantCode, tenant.property?.propertyName, tenant.unit?.unitNumber && `${T.unit} ${tenant.unit.unitNumber}`, `Held by ${landlordHeld ? 'Landlord' : 'Manager'}`].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <View style={styles.strip}>
              <StatStrip items={[
                { label: 'Collected', value: fmtMoney(pos.collected) },
                { label: 'Applied', value: fmtMoney(pos.applied) },
                { label: 'Refunded', value: fmtMoney(num(pos.refunded) + num(pos.landlordRefunded)) },
                { label: 'Still held', value: fmtMoney(available), tone: 'brand' },
              ]} />
            </View>

            {unpaidDepositInvoices.length > 0 ? (
              <Notice
                tone="warning"
                text={`${unpaidDepositInvoices.length} deposit invoice${unpaidDepositInvoices.length > 1 ? 's are' : ' is'} still unpaid (${unpaidDepositInvoices.join(', ')}). A deposit that was never collected cannot be refunded — cancel ${unpaidDepositInvoices.length > 1 ? 'them' : 'it'} with a credit note so the ${T.tenant.toLowerCase()} does not owe it.`}
              />
            ) : null}

            {unbilledPeriods.length > 0 ? (
              <View style={styles.alert}>
                <Text style={styles.alertTitle}>
                  Rent was never billed for {unbilledPeriods.length} period{unbilledPeriods.length > 1 ? 's' : ''} before move-out — about {fmtKES(unbilledRent)} (before tax).
                </Text>
                <Text style={styles.alertText}>
                  {unbilledPeriods.map((r) => `${r.label} (${fmtKES(r.rent)})`).join(' · ')}. Bill them first so the deposit covers them — refunding now would release security for rent still owed.
                </Text>
                <Button title="Open statement" icon="document-text-outline" variant="danger" compact onPress={() => router.push(`/pms/tenants/${id}/statement` as any)} />
                <Pressable style={styles.tickRow} onPress={() => setWaiveUnbilled((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: waiveUnbilled }}>
                  <Tick on={waiveUnbilled} />
                  <Text style={styles.tickText}>These periods are not owed (rent-free, or vacated before them)</Text>
                </Pressable>
              </View>
            ) : null}

            {available <= 0.009 ? (
              <Notice tone="success" icon="checkmark-circle-outline" text={`No deposit is held for this ${T.tenant.toLowerCase()} — nothing left to settle.`} />
            ) : (
              <>
                <Section
                  title="1 · Apply to what is owed"
                  padded={false}
                  right={openItems.length > 0 ? (
                    <View style={styles.headLinks}>
                      <HeadLink title="Oldest first" onPress={() => setApplications(suggestApplications(openItems, available - totals.charged))} />
                      <HeadLink title="Clear" onPress={() => setApplications({})} />
                    </View>
                  ) : undefined}
                >
                  {openItems.length === 0 ? (
                    <Text style={styles.empty}>The {T.tenant.toLowerCase()} owes nothing — the whole deposit can be refunded.</Text>
                  ) : openItems.map((item, i) => (
                    <View key={item._id} style={[styles.itemRow, i > 0 && styles.divider]}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{item.description}</Text>
                        <Text style={styles.itemSub} numberOfLines={1}>
                          {[fmtDate(item.date), item.typeLabel, item.invoiceNumber].filter(Boolean).join(' · ')} · owes {fmtMoney(item.outstanding)}
                        </Text>
                      </View>
                      <TextInput
                        style={styles.cell}
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        placeholderTextColor={theme.color.placeholder}
                        value={applications[item._id] ?? ''}
                        onChangeText={(t) => setApplications((prev) => ({ ...prev, [item._id]: cleanDecimal(t) }))}
                        accessibilityLabel={`Apply to ${item.description}`}
                      />
                    </View>
                  ))}
                </Section>

                <Section title="2 · Move-out charges" right={<HeadLink title="+ Add charge" onPress={() => setCharges((prev) => [...prev, newCharge('landlord')])} />}>
                  {charges.length === 0 ? (
                    <Text style={styles.help}>Damages, cleaning, final bills. Each charge is billed to the {T.tenant.toLowerCase()} and paid from the deposit.</Text>
                  ) : (
                    <View style={styles.body}>
                      {charges.map((row, i) => (
                        <View key={row.key} style={[styles.charge, i > 0 && styles.chargeDivider]}>
                          <View style={styles.chargeTop}>
                            <TextField
                              placeholder="e.g. Repaint bedroom, broken window"
                              value={row.description}
                              onChangeText={(t) => setCharge(row.key, 'description', t)}
                            />
                            <IconButton icon="trash-outline" tone="danger" label="Remove charge" onPress={() => setCharges((prev) => prev.filter((r) => r.key !== row.key))} />
                          </View>
                          <View style={styles.chargeBottom}>
                            <TextField
                              prefix="KES"
                              keyboardType="decimal-pad"
                              placeholder="0.00"
                              value={row.amount}
                              onChangeText={(t) => setCharge(row.key, 'amount', cleanDecimal(t))}
                            />
                            <View style={{ flex: 1 }}>
                              <Chips options={OWNERS} value={row.owner} onChange={(v) => setCharge(row.key, 'owner', v)} />
                            </View>
                          </View>
                        </View>
                      ))}
                      <Text style={styles.help}>Landlord: shows as landlord income on the statement. Manager: manager income.</Text>
                    </View>
                  )}
                </Section>

                <Section title="3 · The rest" right={<Text style={styles.headFig}>Left {fmtMoney(left)}</Text>}>
                  <View style={styles.body}>
                    <Chips
                      options={[{ value: 'refund', label: `Refund to ${T.tenant.toLowerCase()}` }, { value: 'forfeit', label: 'Forfeited' }] as const}
                      value={forfeit.enabled ? 'forfeit' : 'refund'}
                      onChange={(v) => setForfeit((prev) => ({ ...prev, enabled: v === 'forfeit' }))}
                    />

                    {forfeit.enabled ? (
                      <>
                        <FieldLabel label="Kept by" />
                        <Chips options={OWNERS} value={forfeit.owner} onChange={(v) => setForfeit((prev) => ({ ...prev, owner: v }))} />
                        <Text style={styles.help}>
                          Billed as &quot;Security deposit forfeited&quot; and paid from the deposit
                          {forfeit.owner === 'landlord' ? ' — landlord income on the statement.' : ' — manager income, not on the landlord statement.'}
                          {settlement.forfeitToSource === 'property' ? ` Default comes from the ${T.property.toLowerCase()}.` : ` Default set on this ${T.tenant.toLowerCase()}.`}
                        </Text>
                      </>
                    ) : (
                      <>
                        {landlordHeld ? (
                          <Chips
                            options={[{ value: 'landlord_direct', label: 'Landlord paid tenant' }, { value: 'voucher', label: 'We pay (deduct landlord)' }] as const}
                            value={mode}
                            onChange={setMode}
                          />
                        ) : null}
                        <TextField
                          label="Refund amount"
                          prefix="KES"
                          keyboardType="decimal-pad"
                          value={refundShown}
                          onChangeText={(t) => setRefundAmount(cleanDecimal(t))}
                        />
                        <DateField label="Date" value={refundDate} onChange={setRefundDate} />
                        {mode === 'voucher' ? (
                          <>
                            <Dropdown
                              label="Paid from"
                              placeholder="Cash / bank account"
                              selectedId={cashbook?._id}
                              selectedLabel={cashbook?.label}
                              items={cashbooks}
                              onSelect={(item) => { setCashbookId(item._id); setCashbookOpen(false); }}
                              open={cashbookOpen}
                              onToggle={() => setCashbookOpen((o) => !o)}
                              required
                              emptyText="No cash or bank accounts found"
                            />
                            <FieldLabel label="Method" />
                            <Chips options={METHODS} value={method} onChange={setMethod} />
                          </>
                        ) : null}
                        <TextField
                          label="Reference"
                          placeholder={mode === 'voucher' ? 'M-Pesa / cheque no.' : "Landlord's reference"}
                          value={reference}
                          onChangeText={setReference}
                          autoCapitalize="characters"
                          autoCorrect={false}
                        />
                        <TextField label="Notes" placeholder="Optional" value={notes} onChangeText={setNotes} />
                        <Text style={styles.help}>
                          {landlordHeld
                            ? mode === 'voucher'
                              ? 'Paid from our cash and shown on the landlord statement as a deduction — the landlord already has this deposit.'
                              : 'No money moves through our books. This only records that the landlord refunded the tenant, closing the deposit.'
                            : 'Paid from the deposit we hold in trust. The landlord statement is not affected.'}
                        </Text>
                        {totals.refunded > 0 && !canRefund ? <Notice tone="danger" text="You do not have permission to refund deposits." /> : null}
                      </>
                    )}
                  </View>
                </Section>
              </>
            )}

            {steps.length > 0 ? (
              <Section title="Progress">
                <View style={styles.bodyTight}>
                  {steps.map((step) => (
                    <View key={step.id} style={styles.stepRow}>
                      <View style={[styles.stepDot, { backgroundColor: step.state === 'done' ? tones.success.fg : step.state === 'failed' ? tones.danger.fg : step.state === 'running' ? tones.warning.fg : theme.color.border }]} />
                      <Text style={[styles.stepText, step.state === 'failed' && { color: tones.danger.fg }]} numberOfLines={3}>
                        {step.label}{step.detail ? <Text style={styles.stepDetail}> — {step.detail}</Text> : null}
                      </Text>
                    </View>
                  ))}
                </View>
              </Section>
            ) : null}

            {history.length > 0 ? (
              <Section title="Deposit history" padded={false}>
                {history.map((row, i) => (
                  <View key={row.key} style={[styles.histRow, i > 0 && styles.divider]}>
                    <Text style={[styles.histText, row.muted && styles.muted]} numberOfLines={1}>
                      {fmtDate(row.date)} · {row.label}{row.ref ? ` · ${row.ref}` : ''}
                    </Text>
                    <Text style={[styles.histAmt, row.muted && styles.muted]}>{fmtMoney(row.amount)}</Text>
                    {row.reverseId && canRefund ? (
                      <IconButton icon="arrow-undo-outline" label="Reverse this record" onPress={() => reverseLandlordRefund(row.reverseId as string, row.amount)} />
                    ) : null}
                  </View>
                ))}
                <Text style={styles.histNote}>Refund payments are reversed from Payment Vouchers; deposit applications from Receipts.</Text>
              </Section>
            ) : null}
          </ScrollView>

          {available > 0.009 ? (
            <View style={styles.footer}>
              <View style={styles.sumRow}>
                {[
                  { label: 'Applied', value: totals.applied },
                  { label: 'Charged', value: totals.charged + totals.forfeited },
                  { label: mode === 'landlord_direct' && landlordHeld ? 'LL refund' : 'Refund', value: totals.refunded },
                  { label: 'Left held', value: totals.leftHeld, tone: totals.leftHeld > 0.009 || overDrawn ? tones.warning.fg : tones.success.fg },
                ].map((it, i) => (
                  <View key={it.label} style={[styles.sumCell, i > 0 && styles.sumDivider]}>
                    <Text style={theme.type.overline} numberOfLines={1}>{it.label}</Text>
                    <Text style={[styles.sumValue, it.tone ? { color: it.tone } : null]} numberOfLines={1} adjustsFontSizeToFit>{fmtMoney(it.value)}</Text>
                  </View>
                ))}
              </View>
              {overDrawn ? (
                <Text style={[styles.footNote, { color: tones.danger.fg }]}>More is applied than the deposit held.</Text>
              ) : totals.owedAfter > 0.009 ? (
                <Text style={styles.footNote}>{T.tenant} still owes {fmtKES(totals.owedAfter)} — it stays collectible on the statement.</Text>
              ) : null}
              <View style={styles.footBtns}>
                <Button title="Close" variant="outline" flex disabled={posting} onPress={() => router.back()} />
                <Button
                  title={posting ? 'Posting…' : 'Post settlement'}
                  icon="checkmark"
                  flex
                  loading={posting}
                  disabled={overDrawn || nothingToDo || blockedByUnbilled}
                  onPress={post}
                />
              </View>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, radius, space } = theme;
const chip = StyleSheet.create({
  row:       { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chip:      { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.xs, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  active:    { backgroundColor: color.primary, borderColor: color.primary },
  pressed:   { backgroundColor: color.pressed },
  txt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  txtActive: { color: '#fff' },
});

const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:      { paddingVertical: space.md, gap: space.md },
  bodyTight: { paddingVertical: space.sm, gap: space.xs },

  head:     { gap: 2 },
  headName: { fontSize: 16, fontWeight: '800', color: color.text },
  headSub:  { fontSize: 12, color: color.textMuted },
  strip:    { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.xs, overflow: 'hidden' },

  alert:      { gap: space.sm, padding: space.md, borderWidth: 1, borderColor: tones.danger.border, backgroundColor: tones.danger.bg, borderRadius: radius.xs },
  alertTitle: { fontSize: 13, fontWeight: '700', color: tones.danger.fg },
  alertText:  { fontSize: 12, color: tones.danger.fg },
  tickRow:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  tickText:   { flex: 1, fontSize: 12.5, fontWeight: '600', color: tones.danger.fg },
  tick:       { width: 18, height: 18, borderRadius: radius.xs, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  tickOn:     { backgroundColor: color.primary, borderColor: color.primary },

  headLinks: { flexDirection: 'row', gap: space.md },
  headLink:  { fontSize: 12, fontWeight: '700', color: color.primary },
  headFig:   { fontSize: 12, fontWeight: '700', color: color.textSecondary, fontVariant: ['tabular-nums'] },
  empty:     { fontSize: 12.5, color: color.textMuted, padding: space.lg },
  help:      { fontSize: 11.5, color: color.textMuted, paddingVertical: space.xs },

  itemRow:   { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 8 },
  divider:   { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  itemTitle: { fontSize: 13, fontWeight: '700', color: color.text },
  itemSub:   { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  cell:      { width: 96, height: 34, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: radius.xs, paddingHorizontal: 8, textAlign: 'right', fontSize: 13, color: color.text, fontVariant: ['tabular-nums'] },

  charge:        { gap: space.sm },
  chargeDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider, paddingTop: space.md },
  chargeTop:     { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  chargeBottom:  { flexDirection: 'row', alignItems: 'center', gap: space.sm },

  stepRow:    { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  stepDot:    { width: 8, height: 8, marginTop: 5 },
  stepText:   { flex: 1, fontSize: 12.5, color: color.textSecondary },
  stepDetail: { color: color.textMuted },

  histRow:  { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, minHeight: 40 },
  histText: { flex: 1, fontSize: 12.5, color: color.textSecondary },
  histAmt:  { fontSize: 12.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  muted:    { color: color.textFaint, textDecorationLine: 'line-through' },
  histNote: { fontSize: 11, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },

  footer:     { backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.sm, ...theme.shadow.bar },
  sumRow:     { flexDirection: 'row' },
  sumCell:    { flex: 1, paddingHorizontal: space.sm, gap: 2 },
  sumDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  sumValue:   { fontSize: 14, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  footNote:   { fontSize: 11.5, color: color.textMuted },
  footBtns:   { flexDirection: 'row', gap: space.sm },
});
