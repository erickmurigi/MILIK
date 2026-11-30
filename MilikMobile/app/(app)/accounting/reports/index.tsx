import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  RefreshControl, ActivityIndicator, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { fmtKES } from '../../../../utils/pmsFormat';

const AC  = '#064E3B';

const fmt = fmtKES;

const fmtShort = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}KES ${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000)     return `${sign}KES ${(abs / 1_000).toFixed(0)}K`;
  return fmt(n);
};

const today       = () => new Date().toISOString().slice(0, 10);
const startOfYear = () => `${new Date().getFullYear()}-01-01`;

// Section shape returned by buildSectionBuckets
type Section = { label: string; total: number; rows: { code?: string; name: string; amount: number }[] };

// Trial balance row shape
type TBRow = { code?: string; name: string; type: string; debit: number; credit: number };

type ActiveReport = 'trialBalance' | 'incomeStatement' | 'balanceSheet' | 'apAging' | 'liabilitySubledger' | null;

// Raw API responses
type TBResponse  = { rows: TBRow[]; totals: { debit: number; credit: number; balanced: boolean } };
type ISResponse  = { income: { sections: Section[]; total: number }; expenses: { sections: Section[]; total: number }; summary: { totalIncome: number; totalExpenses: number; netProfit: number; resultLabel: string } };
type BSResponse  = { assets: { sections: Section[]; total: number }; liabilities: { sections: Section[]; total: number }; equity: { sections: Section[]; total: number }; summary: { totalAssets: number; totalLiabilities: number; totalEquity: number; balanced: boolean } };

// AP Aging — vendor/landlord payables, distinct from the tenant-side AR aging already built as
// pms/delinquency/index.tsx (same backend getARAgingReport function — not duplicated here).
type AgingBucket = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90plus';
type APAgingRow = {
  voucherId: string; reference: string; narration: string; propertyName: string;
  landlordName: string; vendorName: string | null; dueDate: string; amount: number;
  daysOverdue: number; bucket: AgingBucket;
};
type APAgingResponse = {
  rows: APAgingRow[];
  totals: Record<AgingBucket, number> & { total: number };
};

// Liability Subledger — shape varies by tab: the "landlord" tab's groups ARE the leaf rows
// (propertyName/landlordName/balance, no nested rows); every other tab groups by month/property
// with a subtotal and a nested rows[] whose own fields vary by tab (reference/narration/vendor/
// voucherNo/whtBalance/vatBalance/depositAmount/amount — read generically, see rowAmount/rowLabel).
type LLRow = Record<string, any>;
type LLGroup = { propertyName?: string; propertyCode?: string; monthLabel?: string; landlordName?: string; balance?: number; subtotal?: number; rows?: LLRow[] };
type LLResponse = { tab: string; accountName: string; total: number; groups: LLGroup[] };
const LL_TABS: { key: string; label: string }[] = [
  { key: 'deposits',    label: 'Deposits' },
  { key: 'landlord',    label: 'Landlord Payables' },
  { key: 'unallocated', label: 'Unallocated' },
  { key: 'tax',         label: 'Tax Payable' },
  { key: 'wht',         label: 'WHT Payable' },
];

type AccountingPeriodRow = { _id: string; name: string; status: 'open' | 'closed' | 'locked'; startYmd: string; endYmd: string };

type ReportData = {
  trialBalance?:    TBResponse;
  incomeStatement?: ISResponse;
  balanceSheet?:    BSResponse;
  apAging?:         APAgingResponse;
};

export default function FinancialReportsScreen() {
  const router = useRouter();
  const [startDate, setStartDate]   = useState<string>(startOfYear());
  const [endDate,   setEndDate]     = useState<string>(today());
  const [data,      setData]        = useState<ReportData>({});
  const [active,    setActive]      = useState<ActiveReport>(null);
  const [loading,   setLoading]     = useState(false);
  const [refreshing,setRefreshing]  = useState(false);
  const [expanded,  setExpanded]    = useState<Set<string>>(new Set());

  const [llTab,  setLlTab]  = useState('deposits');
  const [llData, setLlData] = useState<Record<string, LLResponse>>({});
  const [llLoading, setLlLoading] = useState(false);

  const [periods, setPeriods] = useState<AccountingPeriodRow[] | null>(null);

  // Read-only awareness only — posting into a closed/locked period is still handled (and blocked)
  // server-side; this just gives context instead of a confusing rejection.
  useEffect(() => {
    api.get('/accounting-periods')
      .then(({ data: res }) => {
        const flat: AccountingPeriodRow[] = (res?.fiscalYears ?? []).flatMap((fy: any) => fy.periods ?? []);
        setPeriods(flat);
      })
      .catch(() => setPeriods([]));
  }, []);

  const todayYmd = today();
  const currentPeriod = periods?.find(p => p.startYmd <= todayYmd && todayYmd <= p.endYmd) ?? null;

  const toggleSection = (key: string) =>
    setExpanded(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const loadReport = useCallback(async (report: ActiveReport, isRefresh = false) => {
    if (!report) return;
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setActive(report);
    try {
      // Trial balance and balance sheet use asOfDate; income statement uses startDate/endDate;
      // AP aging uses asOf (no 'Date' suffix) — each endpoint's real param name, not a shared guess.
      const params =
        report === 'incomeStatement' ? { startDate, endDate } :
        report === 'apAging'         ? { asOf: endDate } :
        { asOfDate: endDate };

      const endpointMap: Record<string, string> = {
        trialBalance:    '/financial-reports/trial-balance',
        incomeStatement: '/financial-reports/income-statement',
        balanceSheet:    '/financial-reports/balance-sheet',
        apAging:         '/financial-reports/ap-aging',
      };
      if (report === 'liabilitySubledger') {
        setLlLoading(true);
        const { data: apiData } = await api.get('/financial-reports/liability-subledger', { params: { tab: llTab, asOf: endDate } });
        setLlData(prev => ({ ...prev, [llTab]: apiData }));
        setLlLoading(false);
        setLoading(false); setRefreshing(false);
        return;
      }
      const { data: apiData } = await api.get(endpointMap[report], { params });
      // unwrap envelope: API may return { data: { rows, totals } } or { rows, totals } directly
      const res = apiData?.data ?? apiData;
      setData(prev => ({ ...prev, [report]: res }));
    } catch (e: any) {
      Alert.alert('Error', e?.response?.data?.message ?? 'Failed to load report.');
    }
    finally { setLoading(false); setRefreshing(false); }
  }, [startDate, endDate, llTab]);

  const switchLlTab = (tab: string) => {
    setLlTab(tab);
    if (active === 'liabilitySubledger' && !llData[tab]) {
      setLlLoading(true);
      api.get('/financial-reports/liability-subledger', { params: { tab, asOf: endDate } })
        .then(({ data: apiData }) => setLlData(prev => ({ ...prev, [tab]: apiData })))
        .catch((e: any) => Alert.alert('Error', e?.response?.data?.message ?? 'Failed to load liability subledger.'))
        .finally(() => setLlLoading(false));
    }
  };

  const REPORTS = [
    { key: 'trialBalance'        as ActiveReport, label: 'Trial Balance',        icon: 'scale-outline',        color: '#1D4ED8' },
    { key: 'incomeStatement'     as ActiveReport, label: 'Income Statement',     icon: 'trending-up-outline',  color: AC        },
    { key: 'balanceSheet'        as ActiveReport, label: 'Balance Sheet',        icon: 'layers-outline',       color: '#7C3AED' },
    { key: 'apAging'             as ActiveReport, label: 'AP Aging (Payables)',  icon: 'wallet-outline',       color: '#DC2626' },
    { key: 'liabilitySubledger'  as ActiveReport, label: 'Liability Subledger',  icon: 'albums-outline',       color: '#B45309' },
  ];

  const AGING_BUCKET_LABEL: Record<AgingBucket, string> = {
    current: 'Current', d1_30: '1-30 days', d31_60: '31-60 days', d61_90: '61-90 days', d90plus: '90+ days',
  };

  /* ─── AP Aging ─── */
  const renderApAging = () => {
    const ap = data.apAging;
    if (!ap) return null;
    return (
      <View style={styles.reportContent}>
        <View style={styles.bsSummary}>
          {(Object.keys(AGING_BUCKET_LABEL) as AgingBucket[]).map(b => (
            <View key={b} style={styles.bsSumItem}>
              <Text style={styles.bsSumLabel}>{AGING_BUCKET_LABEL[b]}</Text>
              <Text style={[styles.bsSumValue, { fontSize: 11, color: '#DC2626' }]}>{fmtShort(ap.totals?.[b] ?? 0)}</Text>
            </View>
          ))}
        </View>
        <View style={styles.tbTotals}>
          <Text style={[styles.tbTotalLabel, { flex: 1 }]}>TOTAL OUTSTANDING</Text>
          <Text style={[styles.tbTotalDr, { width: 90, color: '#DC2626' }]}>{fmt(ap.totals?.total ?? 0)}</Text>
        </View>
        {(ap.rows ?? []).length === 0 ? (
          <Text style={styles.emptyTxt}>Nothing outstanding as of this date.</Text>
        ) : (ap.rows ?? []).map((r, i) => (
          <View key={r.voucherId || i} style={styles.isRow}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.tbAcct} numberOfLines={1}>{r.vendorName || r.landlordName || r.reference}</Text>
              <Text style={styles.llSub} numberOfLines={1}>{[r.propertyName, r.reference].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[styles.isAmt, { color: '#DC2626' }]}>{fmt(r.amount)}</Text>
              <Text style={styles.llSub}>{AGING_BUCKET_LABEL[r.bucket]}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  };

  /* ─── Liability Subledger ─── */
  const llRowAmount = (r: LLRow) => r.balance ?? r.whtBalance ?? r.vatBalance ?? r.amount ?? r.depositAmount ?? 0;
  const llRowLabel  = (r: LLRow) => r.reference || r.voucherNo || r.tenantName || r.vendor || r.narration || '—';
  const llRowSub    = (r: LLRow) => [r.property, r.unitNumber ? `Unit ${r.unitNumber}` : null, r.narration && r.narration !== llRowLabel(r) ? r.narration : null].filter(Boolean).join(' · ');

  const renderLiabilitySubledger = () => {
    const ll = llData[llTab];
    return (
      <View style={styles.reportContent}>
        <View style={styles.methodGrid}>
          {LL_TABS.map(t => (
            <TouchableOpacity key={t.key} style={[styles.llChip, llTab === t.key && styles.llChipActive]} onPress={() => switchLlTab(t.key)}>
              <Text style={[styles.llChipTxt, llTab === t.key && { color: '#fff' }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {llLoading ? (
          <ActivityIndicator color="#B45309" style={{ marginVertical: 20 }} />
        ) : !ll ? null : (
          <>
            <View style={styles.tbTotals}>
              <Text style={[styles.tbTotalLabel, { flex: 1 }]}>{ll.accountName || 'TOTAL'}</Text>
              <Text style={[styles.tbTotalDr, { width: 100, color: '#B45309' }]}>{fmt(ll.total ?? 0)}</Text>
            </View>
            {(ll.groups ?? []).length === 0 ? (
              <Text style={styles.emptyTxt}>No outstanding balance on this account.</Text>
            ) : !ll.groups[0]?.rows ? (
              // "landlord" tab: groups are flat leaf rows, no nested rows[]
              ll.groups.map((g, i) => (
                <View key={i} style={styles.isRow}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.tbAcct} numberOfLines={1}>{g.propertyName}</Text>
                    {g.landlordName ? <Text style={styles.llSub} numberOfLines={1}>{g.landlordName}</Text> : null}
                  </View>
                  <Text style={[styles.isAmt, { color: '#B45309' }]}>{fmt(g.balance ?? 0)}</Text>
                </View>
              ))
            ) : (
              ll.groups.map((g, gi) => {
                const key = `ll_${llTab}_${gi}`;
                return (
                  <View key={key}>
                    <TouchableOpacity style={styles.sectionHeader} onPress={() => toggleSection(key)}>
                      <View style={styles.sectionHeaderLeft}>
                        <Text style={styles.sectionHeaderTxt}>{(g.monthLabel || g.propertyName || '').toUpperCase()}</Text>
                        <Text style={styles.sectionTotal}>{fmtShort(g.subtotal ?? 0)}</Text>
                      </View>
                      <Ionicons name={expanded.has(key) ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
                    </TouchableOpacity>
                    {expanded.has(key) && (g.rows ?? []).map((r, ri) => (
                      <View key={ri} style={styles.isRow}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.tbAcct} numberOfLines={1}>{llRowLabel(r)}</Text>
                          <Text style={styles.llSub} numberOfLines={1}>{llRowSub(r)}</Text>
                        </View>
                        <Text style={[styles.isAmt, { color: '#B45309' }]}>{fmt(llRowAmount(r))}</Text>
                      </View>
                    ))}
                  </View>
                );
              })
            )}
          </>
        )}
      </View>
    );
  };

  /* ─── Trial Balance ─── */
  const renderTrialBalance = () => {
    const tb = data.trialBalance;
    if (!tb) return null;
    const balanced = tb.totals?.balanced ?? false;
    const rows     = tb.rows ?? [];
    return (
      <View style={styles.reportContent}>
        <View style={[styles.balanceIndicator, { backgroundColor: balanced ? '#D1FAE5' : '#FEE2E2' }]}>
          <Ionicons name={balanced ? 'checkmark-circle' : 'alert-circle'} size={16} color={balanced ? '#065F46' : '#DC2626'} />
          <Text style={[styles.balanceIndicatorTxt, { color: balanced ? '#065F46' : '#DC2626' }]}>
            {balanced ? 'Balanced — Debits = Credits' : `Imbalance: ${fmt(Math.abs((tb.totals?.debit ?? 0) - (tb.totals?.credit ?? 0)))}`}
          </Text>
        </View>
        <View style={styles.tbHeader}>
          <Text style={[styles.tbCol, { flex: 2 }]}>ACCOUNT</Text>
          <Text style={[styles.tbCol, { width: 90, textAlign: 'right' }]}>DEBIT</Text>
          <Text style={[styles.tbCol, { width: 90, textAlign: 'right' }]}>CREDIT</Text>
        </View>
        {rows.map((r, i) => (
          <View key={i} style={styles.tbRow}>
            <Text style={[styles.tbAcct, { flex: 2 }]} numberOfLines={1}>{r.code ? `${r.code} ${r.name}` : r.name}</Text>
            <Text style={[styles.tbDr, { width: 90 }]}>{(r.debit  ?? 0) > 0 ? fmt(r.debit)  : ''}</Text>
            <Text style={[styles.tbCr, { width: 90 }]}>{(r.credit ?? 0) > 0 ? fmt(r.credit) : ''}</Text>
          </View>
        ))}
        <View style={styles.tbTotals}>
          <Text style={[styles.tbTotalLabel, { flex: 2 }]}>TOTAL</Text>
          <Text style={[styles.tbTotalDr, { width: 90 }]}>{fmt(tb.totals?.debit ?? 0)}</Text>
          <Text style={[styles.tbTotalCr, { width: 90 }]}>{fmt(tb.totals?.credit ?? 0)}</Text>
        </View>
      </View>
    );
  };

  /* ─── Income Statement ─── */
  const renderSections = (sections: Section[], colorFn: (a: number) => string, prefix: string) =>
    sections.map((sec, si) => {
      const key = `${prefix}_${si}`;
      return (
        <View key={key}>
          <TouchableOpacity style={styles.sectionHeader} onPress={() => toggleSection(key)}>
            <View style={styles.sectionHeaderLeft}>
              <Text style={styles.sectionHeaderTxt}>{sec.label.toUpperCase()}</Text>
              <Text style={styles.sectionTotal}>{fmtShort(sec.total)}</Text>
            </View>
            <Ionicons name={expanded.has(key) ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
          </TouchableOpacity>
          {expanded.has(key) && (sec.rows ?? []).map((r, ri) => (
            <View key={ri} style={styles.isRow}>
              <Text style={styles.isAcct} numberOfLines={1}>{r.code ? `${r.code} ${r.name}` : r.name}</Text>
              <Text style={[styles.isAmt, { color: colorFn(r.amount) }]}>{fmt(r.amount)}</Text>
            </View>
          ))}
        </View>
      );
    });

  const renderIncomeStatement = () => {
    const is = data.incomeStatement;
    if (!is) return null;
    const net = is.summary?.netProfit ?? 0;
    return (
      <View style={styles.reportContent}>
        <View style={[styles.netCard, { backgroundColor: net >= 0 ? '#D1FAE5' : '#FEE2E2' }]}>
          <Text style={[styles.netLabel, { color: net >= 0 ? '#065F46' : '#DC2626' }]}>{is.summary?.resultLabel?.toUpperCase() ?? (net >= 0 ? 'NET PROFIT' : 'NET LOSS')}</Text>
          <Text style={[styles.netValue, { color: net >= 0 ? '#065F46' : '#DC2626' }]}>{net >= 0 ? '+' : ''}{fmtShort(net)}</Text>
        </View>

        <TouchableOpacity style={styles.sectionHeader} onPress={() => toggleSection('is_income_header')}>
          <View style={styles.sectionHeaderLeft}>
            <Text style={styles.sectionHeaderTxt}>INCOME</Text>
            <Text style={[styles.sectionTotal, { color: '#065F46' }]}>{fmtShort(is.income?.total ?? 0)}</Text>
          </View>
          <Ionicons name={expanded.has('is_income_header') ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
        </TouchableOpacity>
        {expanded.has('is_income_header') && renderSections(is.income?.sections ?? [], () => '#065F46', 'is_inc')}

        <TouchableOpacity style={styles.sectionHeader} onPress={() => toggleSection('is_exp_header')}>
          <View style={styles.sectionHeaderLeft}>
            <Text style={styles.sectionHeaderTxt}>EXPENSES</Text>
            <Text style={[styles.sectionTotal, { color: '#DC2626' }]}>{fmtShort(is.expenses?.total ?? 0)}</Text>
          </View>
          <Ionicons name={expanded.has('is_exp_header') ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
        </TouchableOpacity>
        {expanded.has('is_exp_header') && renderSections(is.expenses?.sections ?? [], () => '#DC2626', 'is_exp')}
      </View>
    );
  };

  /* ─── Balance Sheet ─── */
  const renderBalanceSheet = () => {
    const bs = data.balanceSheet;
    if (!bs) return null;
    const balanced = bs.summary?.balanced ?? false;
    const parts: { key: string; label: string; total: number; sections: Section[]; color: string }[] = [
      { key: 'bs_assets',      label: 'ASSETS',      total: bs.summary?.totalAssets      ?? 0, sections: bs.assets?.sections      ?? [], color: AC       },
      { key: 'bs_liabilities', label: 'LIABILITIES', total: bs.summary?.totalLiabilities ?? 0, sections: bs.liabilities?.sections ?? [], color: '#DC2626' },
      { key: 'bs_equity',      label: 'EQUITY',      total: bs.summary?.totalEquity      ?? 0, sections: bs.equity?.sections      ?? [], color: '#1D4ED8' },
    ];
    return (
      <View style={styles.reportContent}>
        <View style={[styles.balanceIndicator, { backgroundColor: balanced ? '#D1FAE5' : '#FEE2E2' }]}>
          <Ionicons name={balanced ? 'checkmark-circle' : 'alert-circle'} size={16} color={balanced ? '#065F46' : '#DC2626'} />
          <Text style={[styles.balanceIndicatorTxt, { color: balanced ? '#065F46' : '#DC2626' }]}>
            {balanced ? 'Assets = Liabilities + Equity' : 'Balance sheet does not balance'}
          </Text>
        </View>
        <View style={styles.bsSummary}>
          {parts.map(p => (
            <View key={p.key} style={styles.bsSumItem}>
              <Text style={styles.bsSumLabel}>{p.label}</Text>
              <Text style={[styles.bsSumValue, { color: p.color }]}>{fmtShort(p.total)}</Text>
            </View>
          ))}
        </View>
        {parts.map(p => (
          <View key={p.key}>
            <TouchableOpacity style={styles.sectionHeader} onPress={() => toggleSection(p.key + '_h')}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionHeaderTxt}>{p.label}</Text>
                <Text style={[styles.sectionTotal, { color: p.color }]}>{fmtShort(p.total)}</Text>
              </View>
              <Ionicons name={expanded.has(p.key + '_h') ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
            </TouchableOpacity>
            {expanded.has(p.key + '_h') && renderSections(p.sections, () => p.color, p.key)}
          </View>
        ))}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => active && loadReport(active, true)} tintColor={AC} />}
      >
        {/* Accounting period status — awareness only, no close/lock actions here */}
        {currentPeriod ? (
          <View style={[styles.periodStatusBanner, {
            backgroundColor: currentPeriod.status === 'open' ? '#D1FAE5' : currentPeriod.status === 'locked' ? '#FEE2E2' : '#FEF3C7',
          }]}>
            <Ionicons
              name={currentPeriod.status === 'open' ? 'lock-open-outline' : 'lock-closed-outline'}
              size={14}
              color={currentPeriod.status === 'open' ? '#065F46' : currentPeriod.status === 'locked' ? '#DC2626' : '#92400E'}
            />
            <Text style={[styles.periodStatusTxt, {
              color: currentPeriod.status === 'open' ? '#065F46' : currentPeriod.status === 'locked' ? '#DC2626' : '#92400E',
            }]}>
              Current period: {currentPeriod.name} — {currentPeriod.status.toUpperCase()}
            </Text>
          </View>
        ) : null}

        {/* AR Aging lives on the PMS side (pms/delinquency) — same report, not duplicated here */}
        <TouchableOpacity style={styles.arAgingLink} onPress={() => router.push('/pms/delinquency' as any)} activeOpacity={0.8}>
          <Ionicons name="people-outline" size={18} color={AC} />
          <Text style={styles.arAgingLinkTxt}>AR Aging (Tenant Receivables) — view in Delinquency</Text>
          <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
        </TouchableOpacity>

        {/* Period selector */}
        <View style={styles.periodCard}>
          <Text style={styles.periodLabel}>REPORT PERIOD</Text>
          <View style={styles.periodRow}>
            <View style={{ flex: 1 }}>
              <DateField label="From" value={startDate} onChange={setStartDate} required />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="To" value={endDate} onChange={setEndDate} required />
            </View>
          </View>
          <Text style={styles.periodHint}>Trial Balance & Balance Sheet use the "To" date as the as-of date</Text>
        </View>

        {/* Report toggles */}
        {REPORTS.map(r => (
          <View key={r.key}>
            <TouchableOpacity
              style={[styles.reportCard, active === r.key && { borderColor: r.color, borderWidth: 2 }]}
              onPress={() => loadReport(r.key)}
              activeOpacity={0.75}
            >
              <View style={[styles.reportIcon, { backgroundColor: r.color + '15' }]}>
                <Ionicons name={r.icon as any} size={22} color={r.color} />
              </View>
              <Text style={styles.reportLabel}>{r.label}</Text>
              {loading && active === r.key
                ? <ActivityIndicator size="small" color={r.color} />
                : <Ionicons name={active === r.key ? 'chevron-up' : 'chevron-down'} size={18} color="#94A3B8" />
              }
            </TouchableOpacity>

            {active === r.key && !loading && (
              r.key === 'trialBalance'       ? renderTrialBalance()         :
              r.key === 'incomeStatement'    ? renderIncomeStatement()      :
              r.key === 'balanceSheet'       ? renderBalanceSheet()         :
              r.key === 'apAging'            ? renderApAging()              :
              renderLiabilitySubledger()
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 12, paddingBottom: 48 },

  periodCard:  { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  periodLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: '#94A3B8' },
  periodRow:   { flexDirection: 'row', alignItems: 'center', gap: 10 },
  periodHint:  { fontSize: 10, color: '#94A3B8', fontStyle: 'italic' },

  reportCard:  { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  reportIcon:  { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  reportLabel: { flex: 1, fontSize: 15, fontWeight: '700', color: '#0F172A' },

  reportContent: { backgroundColor: '#fff', borderBottomLeftRadius: 14, borderBottomRightRadius: 14, borderWidth: 1, borderTopWidth: 0, borderColor: '#E2E8F0', padding: 14, gap: 8, marginTop: -4 },

  balanceIndicator:    { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, padding: 10 },
  balanceIndicatorTxt: { fontSize: 13, fontWeight: '700' },

  tbHeader:  { flexDirection: 'row', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  tbCol:     { fontSize: 9, fontWeight: '800', color: '#94A3B8', letterSpacing: 0.6 },
  tbRow:     { flexDirection: 'row', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: '#F8FAFC' },
  tbAcct:    { fontSize: 12, color: '#0F172A', fontWeight: '500' },
  tbDr:      { fontSize: 11, fontWeight: '700', color: '#1D4ED8', textAlign: 'right' },
  tbCr:      { fontSize: 11, fontWeight: '700', color: '#7C3AED', textAlign: 'right' },
  tbTotals:  { flexDirection: 'row', paddingTop: 8, borderTopWidth: 1.5, borderTopColor: '#E2E8F0' },
  tbTotalLabel: { fontSize: 11, fontWeight: '800', color: '#0F172A' },
  tbTotalDr:    { fontSize: 12, fontWeight: '900', color: '#1D4ED8', textAlign: 'right' },
  tbTotalCr:    { fontSize: 12, fontWeight: '900', color: '#7C3AED', textAlign: 'right' },

  netCard:  { borderRadius: 12, padding: 14, alignItems: 'center', gap: 4 },
  netLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  netValue: { fontSize: 28, fontWeight: '900' },

  sectionHeader:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  sectionHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionHeaderTxt:  { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, color: '#475569' },
  sectionTotal:      { fontSize: 13, fontWeight: '800', color: '#0F172A' },

  isRow:  { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#F8FAFC' },
  isAcct: { flex: 1, fontSize: 12, color: '#0F172A', fontWeight: '500', paddingRight: 8 },
  isAmt:  { fontSize: 12, fontWeight: '700', color: '#0F172A' },

  bsSummary:  { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, marginBottom: 4, flexWrap: 'wrap' },
  bsSumItem:  { flex: 1, alignItems: 'center', gap: 3, minWidth: 60 },
  bsSumLabel: { fontSize: 9, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.5 },
  bsSumValue: { fontSize: 13, fontWeight: '900' },

  emptyTxt: { fontSize: 13, color: '#94A3B8', textAlign: 'center', paddingVertical: 16 },
  llSub:    { fontSize: 10, color: '#94A3B8' },

  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  llChip:       { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, backgroundColor: '#F8FAFC', borderWidth: 1.5, borderColor: '#E2E8F0' },
  llChipActive: { backgroundColor: '#B45309', borderColor: '#B45309' },
  llChipTxt:    { fontSize: 11, fontWeight: '700', color: '#475569' },

  periodStatusBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  periodStatusTxt:    { fontSize: 12, fontWeight: '700', flex: 1 },

  arAgingLink: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0',
    paddingHorizontal: 14, paddingVertical: 12,
  },
  arAgingLinkTxt: { flex: 1, fontSize: 12, fontWeight: '700', color: '#0F172A' },
});
