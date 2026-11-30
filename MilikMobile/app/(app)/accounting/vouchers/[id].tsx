import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { PAYMENT_METHOD_OPTIONS, VOUCHER_STATUS_CFG } from '../../../../constants/accounting';

const AC  = '#064E3B';

type VoucherLine = {
  _id?: string; description?: string; amount: number; whtRate?: number; whtAmount?: number;
  expenseAccount?: string | null; payableAccount?: string | null;
};

type Voucher = {
  _id:              string;
  voucherNo?:       string;
  dueDate?:         string;
  paidDate?:        string;
  createdAt:        string;
  amount:           number;
  whtAmount?:       number;
  whtNetAmount?:    number;
  narration?:       string;
  reference?:       string;
  status:           string;
  category?:        string;
  paymentMethod?:   string;
  lines?:           VoucherLine[];
  serviceProvider?: { name?: string } | null;
  payeeName?:       string;
  property?:        { propertyName?: string; name?: string } | null;
  liabilityAccount?:{ _id?: string; name?: string; code?: string } | null;
  debitAccount?:    { _id?: string; name?: string; code?: string } | null;
  settlementAccount?:{ _id?: string; name?: string; code?: string } | null;
  approvedBy?:      { surname?: string; otherNames?: string } | null;
  paidBy?:          { surname?: string; otherNames?: string } | null;
  reversedBy?:      { surname?: string; otherNames?: string } | null;
};

const PM_LABELS = Object.fromEntries(PAYMENT_METHOD_OPTIONS.map(m => [m.key, m.label]));
const PM_ICONS: Record<string, string> = {
  cash: 'cash-outline', cheque: 'document-outline',
  bank_transfer: 'card-outline', mobile_money: 'phone-portrait-outline', other: 'ellipsis-horizontal-outline',
};
const personName = (p?: { surname?: string; otherNames?: string } | null) =>
  p ? [p.otherNames, p.surname].filter(Boolean).join(' ') : '';

export default function VoucherDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [voucher,  setVoucher]  = useState<Voucher | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [acting,   setActing]   = useState(false);
  const [error,    setError]    = useState<string | null>(null);

  const [accounts, setAccounts] = useState<DropdownItem[]>([]);
  const accountsById = Object.fromEntries(accounts.map(a => [a._id, a]));

  const [paying,              setPaying]              = useState(false);
  const [settlementAccountId, setSettlementAccountId] = useState('');
  const [settlementAccountLbl,setSettlementAccountLbl]= useState('');
  const [settlementOpen,      setSettlementOpen]      = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/payment-vouchers/${id}`);
      setVoucher(data?.data ?? data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this voucher.'));
    }
    finally { setLoading(false); }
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
            Alert.alert('Error', apiError(err, `Failed to ${label.toLowerCase()}.`));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const confirmPaid = () => {
    if (!voucher?.settlementAccount && !settlementAccountId) {
      Alert.alert('Required', 'Select the cashbook account this payment is settled from.');
      return;
    }
    setStatus('paid', 'Mark as Paid', settlementAccountId ? { settlementAccount: settlementAccountId } : {});
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!voucher) return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ListErrorState message={error ?? 'Voucher not found'} onRetry={load} />
    </SafeAreaView>
  );

  const sc = VOUCHER_STATUS_CFG[voucher.status] ?? VOUCHER_STATUS_CFG.draft;
  const pm = voucher.paymentMethod ?? 'bank_transfer';
  const payee = voucher.serviceProvider?.name || voucher.payeeName || 'Unknown payee';
  const propertyName = voucher.property?.propertyName ?? voucher.property?.name;
  const lines = voucher.lines ?? [];
  const totalWht = voucher.whtAmount ?? 0;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              {voucher.voucherNo ? <Text style={styles.heroNum}>{voucher.voucherNo}</Text> : null}
              <Text style={styles.heroPayee}>{payee}</Text>
              {voucher.narration ? <Text style={styles.heroNarration} numberOfLines={2}>{voucher.narration}</Text> : null}
            </View>
            <View style={[styles.badge, { backgroundColor: sc.color + '25' }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>

          <Text style={styles.heroAmount}>{fmtKES(voucher.amount)}</Text>
          {totalWht > 0 ? (
            <Text style={styles.heroWht}>WHT {fmtKES(totalWht)} · Net {fmtKES(voucher.whtNetAmount ?? (voucher.amount - totalWht))}</Text>
          ) : null}

          <View style={styles.heroMeta}>
            {voucher.dueDate ? (
              <View style={styles.heroMetaItem}>
                <Ionicons name="calendar-outline" size={13} color="rgba(255,255,255,0.6)" />
                <Text style={styles.heroMetaTxt}>Due {fmtDate(voucher.dueDate)}</Text>
              </View>
            ) : null}
            <View style={styles.heroMetaItem}>
              <Ionicons name={(PM_ICONS[pm] as any) ?? 'cash-outline'} size={13} color="rgba(255,255,255,0.6)" />
              <Text style={styles.heroMetaTxt}>{PM_LABELS[pm] ?? pm}</Text>
            </View>
            {propertyName ? (
              <View style={styles.heroMetaItem}>
                <Ionicons name="business-outline" size={13} color="rgba(255,255,255,0.6)" />
                <Text style={styles.heroMetaTxt}>{propertyName}</Text>
              </View>
            ) : null}
            {voucher.reference ? (
              <View style={styles.heroMetaItem}>
                <Ionicons name="link-outline" size={13} color="rgba(255,255,255,0.6)" />
                <Text style={styles.heroMetaTxt}>{voucher.reference}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Lines */}
        {lines.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>LINES</Text>
            {lines.map((line, i) => (
              <View key={line._id ?? String(i)} style={[styles.lineRow, i > 0 && styles.lineRowBorder]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lineDesc} numberOfLines={1}>{line.description || `Line ${i + 1}`}</Text>
                  {line.expenseAccount ? (
                    <TouchableOpacity onPress={() => router.push(`/accounting/chart-of-accounts/${line.expenseAccount}` as any)}>
                      <Text style={[styles.lineAccount, styles.lineAccountLink]}>
                        {accountsById[line.expenseAccount]?.label ?? 'Expense account'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.lineAmount}>{fmtKES(line.amount)}</Text>
                  {(line.whtAmount ?? 0) > 0 ? (
                    <Text style={styles.lineWht}>WHT {fmtKES(line.whtAmount!)}</Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}

        {/* GL Accounts */}
        {(voucher.liabilityAccount || voucher.debitAccount || voucher.settlementAccount) && (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>GL ACCOUNTS</Text>
            {voucher.debitAccount && (
              <AccountRow icon="albums-outline" color="#7C3AED" bg="#F3E8FF" type="Debit Account" account={voucher.debitAccount} router={router} />
            )}
            {voucher.liabilityAccount && (
              <AccountRow icon="swap-horizontal-outline" color="#1D4ED8" bg="#EFF6FF" type="Payable Account" account={voucher.liabilityAccount} router={router} />
            )}
            {voucher.settlementAccount && (
              <AccountRow icon="card-outline" color={AC} bg="#ECFDF5" type="Settlement Account" account={voucher.settlementAccount} router={router} />
            )}
          </View>
        )}

        {/* Audit trail */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>AUDIT</Text>
          {personName(voucher.approvedBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="checkmark-circle-outline" size={14} color="#065F46" />
              <Text style={styles.auditLabel}>Approved by</Text>
              <Text style={styles.auditValue}>{personName(voucher.approvedBy)}</Text>
            </View>
          ) : null}
          {personName(voucher.paidBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="cash-outline" size={14} color={AC} />
              <Text style={styles.auditLabel}>Paid by</Text>
              <Text style={styles.auditValue}>{personName(voucher.paidBy)}</Text>
            </View>
          ) : null}
          {personName(voucher.reversedBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="refresh-outline" size={14} color="#DC2626" />
              <Text style={styles.auditLabel}>Reversed by</Text>
              <Text style={styles.auditValue}>{personName(voucher.reversedBy)}</Text>
            </View>
          ) : null}
          <View style={styles.auditRow}>
            <Ionicons name="time-outline" size={14} color="#94A3B8" />
            <Text style={styles.auditLabel}>Created</Text>
            <Text style={styles.auditValue}>{fmtDate(voucher.createdAt)}</Text>
          </View>
        </View>

        {/* Inline settlement-account picker, shown while confirming "Mark as Paid" */}
        {paying && !voucher.settlementAccount ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>SETTLE FROM</Text>
            <Dropdown
              label="CASHBOOK / BANK ACCOUNT"
              placeholder="Select settlement account"
              selectedId={settlementAccountId}
              selectedLabel={settlementAccountLbl}
              items={accounts}
              open={settlementOpen}
              required
              onToggle={() => setSettlementOpen(v => !v)}
              onSelect={(item) => { setSettlementAccountId(item._id); setSettlementAccountLbl(item.label); setSettlementOpen(false); }}
            />
            <View style={styles.payActions}>
              <TouchableOpacity style={styles.payCancelBtn} onPress={() => setPaying(false)}>
                <Text style={styles.payCancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.paySaveBtn} onPress={confirmPaid}>
                <Text style={styles.paySaveTxt}>Confirm Payment</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

      </ScrollView>

      {/* Action buttons */}
      {acting ? (
        <View style={styles.actionsWrap}>
          <ActivityIndicator color={AC} />
        </View>
      ) : !paying ? (
        <ActionBar status={voucher.status} onApprove={() => setStatus('approved', 'Approve')} onPay={() => (voucher.settlementAccount ? confirmPaid() : setPaying(true))} onReverse={() => setStatus('reversed', 'Reverse')} />
      ) : null}
    </SafeAreaView>
  );
}

function AccountRow({ icon, color, bg, type, account, router }: {
  icon: string; color: string; bg: string; type: string;
  account: { _id?: string; name?: string; code?: string };
  router: ReturnType<typeof import('expo-router').useRouter>;
}) {
  const Wrapper = account._id ? TouchableOpacity : View;
  return (
    <Wrapper
      style={styles.accountRow}
      {...(account._id ? { activeOpacity: 0.7, onPress: () => router.push(`/accounting/chart-of-accounts/${account._id}` as any) } : {})}
    >
      <View style={[styles.accountBadge, { backgroundColor: bg }]}>
        <Ionicons name={icon as any} size={14} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.accountType}>{type}</Text>
        <Text style={styles.accountName}>{account.name}</Text>
      </View>
      {account.code ? <Text style={styles.accountCode}>{account.code}</Text> : null}
      {account._id ? <Ionicons name="chevron-forward" size={14} color="#CBD5E1" /> : null}
    </Wrapper>
  );
}

function ActionBar({ status, onApprove, onPay, onReverse }: { status: string; onApprove: () => void; onPay: () => void; onReverse: () => void }) {
  if (status === 'draft') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#7C3AED' }]} onPress={onApprove}>
          <Ionicons name="checkmark-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Approve</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: AC }]} onPress={onPay}>
          <Ionicons name="cash-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Mark as Paid</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (status === 'approved') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: AC }]} onPress={onPay}>
          <Ionicons name="cash-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Mark as Paid</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (status === 'paid') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#DC2626' }]} onPress={onReverse}>
          <Ionicons name="refresh-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Reverse</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 14, paddingBottom: 16 },

  hero: {
    backgroundColor: AC, borderRadius: 18, padding: 20, gap: 6,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 6,
  },
  heroTop:     { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  heroNum:     { fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.5)', letterSpacing: 0.8, marginBottom: 2 },
  heroPayee:   { fontSize: 20, fontWeight: '900', color: '#fff' },
  heroNarration:{ fontSize: 13, color: 'rgba(255,255,255,0.65)', marginTop: 2 },
  heroAmount:  { fontSize: 32, fontWeight: '900', color: '#fff', letterSpacing: -0.5, marginTop: 4 },
  heroWht:     { fontSize: 12, color: 'rgba(255,255,255,0.65)', fontWeight: '600' },
  heroMeta:    { flexDirection: 'row', gap: 14, flexWrap: 'wrap', marginTop: 6 },
  heroMetaItem:{ flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroMetaTxt: { fontSize: 12, color: 'rgba(255,255,255,0.65)', fontWeight: '500' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeTxt: { fontSize: 11, fontWeight: '800' },

  card: {
    backgroundColor: '#fff', borderRadius: 16, borderWidth: 1,
    borderColor: '#E2E8F0', padding: 16, gap: 12,
  },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },

  lineRow:       { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8, gap: 10 },
  lineRowBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  lineDesc:      { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  lineAccount:   { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  lineAccountLink: { color: AC, fontWeight: '700', textDecorationLine: 'underline' },
  lineAmount:    { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  lineWht:       { fontSize: 11, color: '#D97706', fontWeight: '600', marginTop: 2 },

  accountRow:  { flexDirection: 'row', alignItems: 'center', gap: 10 },
  accountBadge:{ width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  accountType: { fontSize: 10, fontWeight: '700', color: '#94A3B8', marginBottom: 2 },
  accountName: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  accountCode: { fontSize: 12, fontWeight: '800', color: '#94A3B8' },

  auditRow:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
  auditLabel: { fontSize: 12, color: '#94A3B8', flex: 1 },
  auditValue: { fontSize: 13, fontWeight: '600', color: '#0F172A' },

  payActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  payCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  payCancelTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },
  paySaveBtn:  { backgroundColor: AC, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  paySaveTxt:  { fontSize: 13, fontWeight: '700', color: '#fff' },

  actionsWrap: {
    borderTopWidth: 1, borderTopColor: '#E2E8F0',
    backgroundColor: '#fff', padding: 16,
    flexDirection: 'row', gap: 10,
  },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 7,
    borderRadius: 14, paddingVertical: 14,
  },
  actionBtnTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});
