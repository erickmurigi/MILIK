import { useEffect, useState, useCallback, useMemo } from 'react';
import { View, ScrollView, Alert, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, ErrorState, Notice, theme,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { PAYMENT_METHOD_OPTIONS, VOUCHER_STATUS_CFG } from '../../../../constants/accounting';

type Person = { _id?: string; surname?: string; otherNames?: string } | null;
type Account = { _id?: string; name?: string; code?: string } | null;

type VoucherLine = {
  _id?: string; description?: string; amount: number; whtRate?: number; whtAmount?: number;
  expenseAccount?: string | null; payableAccount?: string | null;
};

type Voucher = {
  _id: string;
  voucherNo?: string;
  dueDate?: string;
  paidDate?: string;
  createdAt: string;
  amount: number;
  whtAmount?: number;
  whtNetAmount?: number;
  narration?: string;
  reference?: string;
  status: string;
  category?: string;
  paymentMethod?: string;
  lines?: VoucherLine[];
  serviceProvider?: { name?: string } | null;
  payeeName?: string;
  property?: { propertyName?: string; name?: string } | null;
  liabilityAccount?: Account;
  debitAccount?: Account;
  settlementAccount?: Account;
  createdBy?: Person | string;
  sourceRequisition?: unknown;
  approvedBy?: Person;
  paidBy?: Person;
  reversedBy?: Person;
};

const PM_LABELS = Object.fromEntries(PAYMENT_METHOD_OPTIONS.map(m => [m.key, m.label]));
const personName = (p?: Person) => (p ? [p.otherNames, p.surname].filter(Boolean).join(' ') : '');
const accountLabel = (a?: Account) => (a?.name ? `${a.code ? `${a.code} · ` : ''}${a.name}` : '');

export default function VoucherDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can, selfBlock } = useApprovals();

  const [voucher, setVoucher] = useState<Voucher | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<DropdownItem[]>([]);
  const accountsById = useMemo(() => Object.fromEntries(accounts.map(a => [a._id, a])), [accounts]);

  const [paying, setPaying] = useState(false);
  const [settleId, setSettleId] = useState('');
  const [settleLbl, setSettleLbl] = useState('');
  const [settleOpen, setSettleOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/payment-vouchers/${id}`);
      setVoucher(data?.data ?? data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this voucher.'));
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    api.get('/chart-of-accounts', { params: { limit: 500 } })
      .then(({ data }) => {
        const raw = data?.data ?? data;
        const rows = Array.isArray(raw) ? raw : (raw?.accounts ?? []);
        setAccounts(rows.map((a: any) => ({ _id: a._id, label: a.name, sublabel: a.code })));
      })
      .catch(() => {});
  }, []);

  const setStatus = (status: string, label: string, body: Record<string, unknown> = {}) => {
    Alert.alert(label, `${label} this voucher?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: label,
        style: status === 'reversed' ? 'destructive' : 'default',
        onPress: async () => {
          setActing(true);
          try {
            await api.put(`/payment-vouchers/${id}/status`, { status, ...body });
            setPaying(false);
            await load();
          } catch (err: unknown) {
            Alert.alert('Not done', apiError(err, `Failed to ${label.toLowerCase()}.`));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const confirmPaid = () => {
    if (!voucher?.settlementAccount && !settleId) {
      Alert.alert('Settlement account needed', 'Choose the cashbook or bank account this payment is made from.');
      return;
    }
    setStatus('paid', 'Mark as Paid', settleId ? { settlementAccount: settleId } : {});
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!voucher) return <Screen><ErrorState message={error ?? 'Voucher not found'} onRetry={load} /></Screen>;

  const sc = VOUCHER_STATUS_CFG[voucher.status] ?? VOUCHER_STATUS_CFG.draft;
  const pm = voucher.paymentMethod ?? 'bank_transfer';
  const payee = voucher.serviceProvider?.name || voucher.payeeName || 'Unknown payee';
  const propertyName = voucher.property?.propertyName ?? voucher.property?.name;
  const lines = voucher.lines ?? [];
  const totalWht = voucher.whtAmount ?? 0;

  // Rights, exactly as the server checks them: approving needs "approve"; paying needs "process",
  // and paying a draft approves it on the way, so it needs "approve" too.
  const isDraft = voucher.status === 'draft';
  const canApprove = can('paymentVouchers', 'approve', 'accounts');
  const canProcess = can('paymentVouchers', 'process', 'accounts');
  const canReverse = can('paymentVouchers', 'reverse', 'accounts');
  const makerBlock = isDraft && !voucher.sourceRequisition ? selfBlock(voucher.createdBy, 'payment voucher') : '';
  const approveReason = !canApprove ? "You don't have the right to approve payment vouchers." : makerBlock;
  const payReason = !canProcess ? "You don't have the right to pay payment vouchers."
    : isDraft ? approveReason : '';

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <SummaryHeader
          overline={voucher.voucherNo}
          title={payee}
          subtitle={voucher.narration}
          status={voucher.status}
          statusTone={sc.tone}
          amount={fmtKES(voucher.amount)}
          amountCaption={totalWht > 0 ? `WHT ${fmtKES(totalWht)} · Net ${fmtKES(voucher.whtNetAmount ?? voucher.amount - totalWht)}` : undefined}
          meta={[
            { icon: 'calendar-outline', text: voucher.dueDate ? `Due ${fmtDate(voucher.dueDate)}` : null },
            { icon: 'wallet-outline', text: PM_LABELS[pm] ?? pm },
            { icon: 'business-outline', text: propertyName },
            { icon: 'link-outline', text: voucher.reference },
          ]}
        />

        {lines.length > 0 ? (
          <Section title={`Lines · ${lines.length}`}>
            {lines.map((line, i) => (
              <KeyValue
                key={line._id ?? String(i)}
                label={[line.description || `Line ${i + 1}`, line.expenseAccount ? accountsById[line.expenseAccount]?.label : null].filter(Boolean).join(' · ')}
                value={(line.whtAmount ?? 0) > 0 ? `${fmtKES(line.amount)}  (WHT ${fmtKES(line.whtAmount!)})` : fmtKES(line.amount)}
                onPress={line.expenseAccount ? () => router.push(`/accounting/chart-of-accounts/${line.expenseAccount}` as any) : undefined}
                last={i === lines.length - 1}
              />
            ))}
          </Section>
        ) : null}

        {voucher.debitAccount || voucher.liabilityAccount || voucher.settlementAccount ? (
          <Section title="Ledger accounts">
            {[
              { label: 'Debit', a: voucher.debitAccount },
              { label: 'Payable', a: voucher.liabilityAccount },
              { label: 'Paid from', a: voucher.settlementAccount },
            ].filter(r => r.a?.name).map((r, i, arr) => (
              <KeyValue
                key={r.label}
                label={r.label}
                value={accountLabel(r.a)}
                onPress={r.a?._id ? () => router.push(`/accounting/chart-of-accounts/${r.a!._id}` as any) : undefined}
                last={i === arr.length - 1}
              />
            ))}
          </Section>
        ) : null}

        <Section title="History">
          <KeyValue label="Created" value={fmtDate(voucher.createdAt)} />
          <KeyValue label="Approved by" value={personName(voucher.approvedBy)} />
          <KeyValue label="Paid by" value={personName(voucher.paidBy)} />
          <KeyValue label="Paid on" value={voucher.paidDate ? fmtDate(voucher.paidDate) : ''} />
          <KeyValue label="Reversed by" value={personName(voucher.reversedBy)} tone="danger" last />
        </Section>

        {paying && !voucher.settlementAccount ? (
          <Section title="Pay from">
            <View style={styles.payBody}>
              <Notice tone="info" text="Choose the cashbook or bank account this payment comes out of." />
              <Dropdown
                label="Cashbook / bank account"
                placeholder="Select account"
                selectedId={settleId}
                selectedLabel={settleLbl}
                items={accounts}
                open={settleOpen}
                required
                onToggle={() => setSettleOpen(v => !v)}
                onSelect={(item) => { setSettleId(item._id); setSettleLbl(item.label); setSettleOpen(false); }}
              />
            </View>
          </Section>
        ) : null}
      </ScrollView>

      {paying ? (
        <ActionBar>
          <Button title="Cancel" variant="outline" flex onPress={() => setPaying(false)} />
          <Button title="Confirm payment" icon="cash-outline" flex loading={acting} onPress={confirmPaid} />
        </ActionBar>
      ) : isDraft ? (
        <ActionBar note={approveReason || (payReason && payReason !== approveReason ? payReason : undefined)}>
          <Button title="Approve" icon="checkmark" variant="approve" flex disabled={!!approveReason} loading={acting} onPress={() => setStatus('approved', 'Approve')} />
          <Button title="Mark as paid" icon="cash-outline" flex disabled={!!payReason || acting} onPress={() => (voucher.settlementAccount ? confirmPaid() : setPaying(true))} />
        </ActionBar>
      ) : voucher.status === 'approved' ? (
        <ActionBar note={payReason || undefined}>
          <Button title="Mark as paid" icon="cash-outline" flex disabled={!!payReason} loading={acting} onPress={() => (voucher.settlementAccount ? confirmPaid() : setPaying(true))} />
        </ActionBar>
      ) : voucher.status === 'paid' && canReverse ? (
        <ActionBar>
          <Button title="Reverse" icon="arrow-undo-outline" variant="danger" flex loading={acting} onPress={() => setStatus('reversed', 'Reverse')} />
        </ActionBar>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll:  { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
  payBody: { paddingVertical: theme.space.md, gap: theme.space.md },
});
