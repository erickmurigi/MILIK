import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, Segmented, ListRow, RowSeparator, StatusPill, Button, IconButton, Fab, EmptyState, ErrorState, LoadingFooter,
  Section, TextField, FieldLabel, FormFooter, formStyles, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { usePagedList, Page } from '../../../../hooks/usePagedList';
import { apiError } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';

const fmt = (n: number) =>
  `KES ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type PettyCashAccount = {
  _id:        string;
  name:       string;
  balance:    number;
  floatLimit: number;
  custodian?: { name?: string };
  isActive:   boolean;
};

type Disbursement = {
  _id:              string;
  description:      string;
  amount:           number;
  date:             string;
  status:           string; // 'active' | 'void'
  voucherNumber?:   string;
  pettyCashAccount?:{ name?: string; voucherPrefix?: string };
  property?:        { propertyName?: string };
  payee?:           string;
};

type DisbFilter = 'all' | 'active' | 'void';
type Period     = '1M'  | '3M'  | '6M'  | '1Y' | 'All';

const TABS = [{ key: 'accounts', label: 'Accounts' }, { key: 'disbursements', label: 'Disbursements' }] as const;
type Tab = typeof TABS[number]['key'];

const DISB_FILTER_TABS: { key: DisbFilter; label: string }[] = [
  { key: 'all',    label: 'All'    },
  { key: 'active', label: 'Active' },
  { key: 'void',   label: 'Voided' },
];

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: 'This month'    },
  { key: '3M',  label: 'Last 3 months' },
  { key: '6M',  label: 'Last 6 months' },
  { key: '1Y',  label: 'This year'     },
  { key: 'All', label: 'All time'      },
];

const getPeriodDates = (p: Period): { startDate?: string; endDate?: string } => {
  if (p === 'All') return {};
  const today = new Date();
  const endDate = today.toISOString().slice(0, 10);
  let from: Date;
  if      (p === '1M') from = new Date(today.getFullYear(), today.getMonth(),     1);
  else if (p === '3M') from = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  else if (p === '6M') from = new Date(today.getFullYear(), today.getMonth() - 5, 1);
  else                 from = new Date(today.getFullYear(), 0, 1);
  return { startDate: from.toISOString().slice(0, 10), endDate };
};

export default function PettyCashScreen() {
  const { can } = useApprovals();
  const [tab,           setTab]           = useState<Tab>('accounts');
  const [accounts,      setAccounts]      = useState<PettyCashAccount[]>([]);
  const [acctLoading,   setAcctLoading]   = useState(true);
  const [acctError,     setAcctError]     = useState<string | null>(null);
  const [acctRefreshing,setAcctRefreshing]= useState(false);
  const [disbFilter,    setDisbFilter]    = useState<DisbFilter>('all');
  const [period,        setPeriod]        = useState<Period>('3M');

  // New disbursement modal
  const [showDisbModal, setShowDisbModal] = useState(false);
  const [dAccount,      setDAccount]      = useState('');
  const [dDesc,         setDDesc]         = useState('');
  const [dAmount,       setDAmount]       = useState('');
  const [dDate,         setDDate]         = useState(todayStr());
  const [dPayee,        setDPayee]        = useState('');
  const [saving,        setSaving]        = useState(false);

  const loadAccounts = useCallback(async (isRefresh = false) => {
    isRefresh ? setAcctRefreshing(true) : setAcctLoading(true);
    try {
      const res = await api.get('/petty-cash/accounts');
      const raw = res.data?.data ?? res.data;
      setAccounts(Array.isArray(raw) ? raw : (raw?.accounts ?? []));
      setAcctError(null);
    } catch (err) {
      setAcctError(apiError(err, 'Could not load petty cash accounts.'));
      if (!isRefresh) setAccounts([]);
    }
    finally { setAcctLoading(false); setAcctRefreshing(false); }
  }, []);

  useEffect(() => { loadAccounts(); }, [loadAccounts]);

  const fetchDisbPage = useCallback(async (page: number): Promise<Page<Disbursement>> => {
    const params: Record<string, string> = { page: String(page), limit: '50' };
    if (disbFilter !== 'all') params.status = disbFilter;
    const { startDate, endDate } = getPeriodDates(period);
    if (startDate) params.startDate = startDate;
    if (endDate)   params.endDate   = endDate;
    const { data } = await api.get('/petty-cash/disbursements', { params });
    const items: Disbursement[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [disbFilter, period]);

  const {
    items: disbursements, loading: disbLoading, refreshing: disbRefreshing, loadingMore: disbLoadingMore,
    error: disbError, refresh: refreshDisb, retry: retryDisb, loadMore: loadMoreDisb,
  } = usePagedList<Disbursement>(fetchDisbPage, `${disbFilter}|${period}`, 'accounting/petty-cash');

  const handleRefresh = () => {
    if (tab === 'accounts') loadAccounts(true);
    else                    refreshDisb();
  };

  const handleDisburse = async () => {
    if (!dAccount)        { milikAlert('Account needed', 'Select an account.');      return; }
    if (!dDesc.trim())    { milikAlert('Description needed', 'Enter a description.'); return; }
    if (!parseFloat(dAmount) || parseFloat(dAmount) <= 0) { milikAlert('Amount needed', 'Enter an amount greater than zero.'); return; }
    setSaving(true);
    try {
      await api.post('/petty-cash/disbursements', {
        account:     dAccount,
        description: dDesc.trim(),
        amount:      parseFloat(dAmount),
        date:        dDate,
        payee:       dPayee.trim() || undefined,
      });
      setShowDisbModal(false);
      setDDesc(''); setDAmount(''); setDPayee('');
      loadAccounts(true);
      refreshDisb();
    } catch (err: any) {
      milikAlert('Not saved', err?.response?.data?.message ?? 'Could not record the disbursement.');
    } finally { setSaving(false); }
  };

  const voidDisb = (id: string, desc: string) => {
    milikAlert('Void disbursement?', `Void "${desc}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Void', style: 'destructive',
        onPress: async () => {
          try { await api.put(`/petty-cash/disbursements/${id}/void`); refreshDisb(); loadAccounts(true); }
          catch (err: any) { milikAlert('Not done', err?.response?.data?.message ?? 'Could not void the disbursement.'); }
        },
      },
    ]);
  };

  if (acctLoading && tab === 'accounts') return <MilikLoader fullscreen />;

  const canCreate = can('pettyCash', 'create', 'accounts');
  const canVoid   = can('pettyCash', 'reverse', 'accounts');

  return (
    <Screen>
      <View style={styles.segWrap}>
        <Segmented items={TABS} value={tab} onChange={setTab} />
      </View>

      {tab === 'disbursements' ? (
        <View style={styles.filters}>
          <DropdownFilter title="Status" value={disbFilter} options={DISB_FILTER_TABS} onChange={k => setDisbFilter(k as DisbFilter)} style={{ flex: 1 }} />
          <DropdownFilter title="Period" value={period} options={PERIOD_TABS} onChange={k => setPeriod(k as Period)} style={{ flex: 1 }} />
        </View>
      ) : null}

      {tab === 'accounts' ? (
        <FlatList
          data={accounts}
          keyExtractor={a => a._id}
          contentContainerStyle={canCreate ? listStyles.content : listStyles.contentNoFab}
          ItemSeparatorComponent={RowSeparator}
          refreshControl={<RefreshControl refreshing={acctRefreshing} onRefresh={handleRefresh} tintColor={theme.color.primary} />}
          ListEmptyComponent={
            acctError ? <ErrorState message={acctError} onRetry={() => loadAccounts()} />
              : <EmptyState icon="wallet-outline" title="No petty cash accounts" message="Accounts set up on the web appear here." />
          }
          renderItem={({ item: acct }) => {
            const remaining = acct.floatLimit > 0 ? Math.max(0, Math.min(1, acct.balance / acct.floatLimit)) : 0;
            const isLow = acct.balance < acct.floatLimit * 0.2;
            return (
              <View style={styles.acct}>
                <View style={styles.acctTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.acctName} numberOfLines={1}>
                      {acct.name}{acct.custodian?.name ? <Text style={styles.muted}> · {acct.custodian.name}</Text> : null}
                    </Text>
                    <Text style={styles.muted}>Float {fmt(acct.floatLimit)}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 2 }}>
                    <Text style={[styles.balance, isLow && { color: tones.danger.fg }]}>{fmt(acct.balance)}</Text>
                    {isLow ? <StatusPill label="Low" tone="danger" /> : null}
                  </View>
                </View>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${remaining * 100}%` }, isLow && { backgroundColor: tones.danger.fg }]} />
                </View>
                {canCreate ? (
                  <Button title="Record disbursement" icon="remove-circle-outline" variant="outline" compact
                    onPress={() => { setDAccount(acct._id); setShowDisbModal(true); }} style={{ alignSelf: 'flex-start' }} />
                ) : null}
              </View>
            );
          }}
        />
      ) : (
        disbLoading ? <MilikLoader fullscreen /> : (
          <FlatList
            data={disbursements}
            keyExtractor={d => d._id}
            contentContainerStyle={canCreate ? listStyles.content : listStyles.contentNoFab}
            ItemSeparatorComponent={RowSeparator}
            refreshControl={<RefreshControl refreshing={disbRefreshing} onRefresh={handleRefresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMoreDisb}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              disbError ? <ErrorState message={disbError} onRetry={retryDisb} />
                : <EmptyState icon="cash-outline" title="No disbursements" message="Nothing recorded for these filters." />
            }
            ListFooterComponent={<LoadingFooter visible={disbLoadingMore} />}
            renderItem={({ item: disb }) => {
              const isVoid = disb.status === 'void';
              const detail = [disb.payee, disb.pettyCashAccount?.name, disb.property?.propertyName].filter(Boolean).join(' · ');
              return (
                <ListRow
                  overline={disb.voucherNumber}
                  title={disb.description}
                  subtitle={detail || null}
                  meta={fmtDate(disb.date)}
                  amount={fmt(disb.amount)}
                  statusLabel={isVoid ? 'Voided' : undefined}
                  statusTone={isVoid ? 'neutral' : undefined}
                  right={!isVoid && canVoid ? (
                    <Pressable hitSlop={10} onPress={() => voidDisb(disb._id, disb.description)} accessibilityRole="button" accessibilityLabel={`Void ${disb.description}`}>
                      <Text style={styles.voidTxt}>Void</Text>
                    </Pressable>
                  ) : undefined}
                />
              );
            }}
          />
        )
      )}

      {canCreate ? <Fab label="Record disbursement" onPress={() => { setDAccount(accounts[0]?._id ?? ''); setShowDisbModal(true); }} /> : null}

      {/* Record disbursement */}
      <Modal visible={showDisbModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowDisbModal(false)}>
        <SafeAreaView style={styles.modal} edges={['top', 'bottom']}>
          <View style={styles.modalHeader}>
            <Text style={[theme.type.title, { flex: 1 }]}>Record disbursement</Text>
            <IconButton icon="close" label="Close" onPress={() => setShowDisbModal(false)} />
          </View>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled">
              <Section title="Disbursement">
                <View style={styles.body}>
                  {accounts.length > 1 ? (
                    <View style={{ gap: space.sm }}>
                      <FieldLabel label="Account" required />
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }}>
                        {accounts.map(a => <Chip key={a._id} label={a.name} active={dAccount === a._id} onPress={() => setDAccount(a._id)} />)}
                      </ScrollView>
                    </View>
                  ) : null}
                  <DateField label="Date" value={dDate} onChange={setDDate} required />
                  <TextField label="Description" required value={dDesc} onChangeText={setDDesc} placeholder="What was bought" multiline />
                  <TextField label="Payee" value={dPayee} onChangeText={setDPayee} placeholder="Who was paid (optional)" />
                  <TextField label="Amount" required prefix="KES" value={dAmount} onChangeText={setDAmount} keyboardType="decimal-pad" placeholder="0.00" selectTextOnFocus />
                </View>
              </Section>
            </ScrollView>
            <FormFooter>
              <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => setShowDisbModal(false)} />
              <Button title="Record" icon="cash-outline" flex loading={saving} onPress={handleDisburse} />
            </FormFooter>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </Screen>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  segWrap: { paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface },
  filters: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  body:    { paddingVertical: space.md, gap: space.md },
  muted:   { fontSize: 12, color: color.textMuted, fontWeight: '400' },

  acct:     { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  acctTop:  { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  acctName: { fontSize: 14.5, fontWeight: '600', color: color.text },
  balance:  { fontSize: 15, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  track:    { height: 4, borderRadius: 2, backgroundColor: color.surfaceAlt, overflow: 'hidden' },
  fill:     { height: 4, backgroundColor: color.primary },
  voidTxt:  { fontSize: 12, fontWeight: '700', color: tones.danger.fg, paddingTop: 2 },

  modal:       { flex: 1, backgroundColor: color.background },
  modalHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, minHeight: 52, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },

  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
