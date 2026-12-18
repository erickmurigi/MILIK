import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, Section as Panel, StatStrip, StatusPill, Notice, ListRow, RowSeparator, FieldRow, LoadingFooter, theme, tones,
} from '../../../../components/milik';
import { fmtKES } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';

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
  { key: 'landlord',    label: 'Landlord payables' },
  { key: 'unallocated', label: 'Unallocated' },
  { key: 'tax',         label: 'Tax payable' },
  { key: 'wht',         label: 'WHT payable' },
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
      milikAlert('Not loaded', e?.response?.data?.message ?? 'Failed to load report.');
    }
    // llLoading is cleared here too: a failed subledger load used to leave its spinner running for good.
    finally { setLoading(false); setRefreshing(false); setLlLoading(false); }
  }, [startDate, endDate, llTab]);

  const switchLlTab = (tab: string) => {
    setLlTab(tab);
    if (active === 'liabilitySubledger' && !llData[tab]) {
      setLlLoading(true);
      api.get('/financial-reports/liability-subledger', { params: { tab, asOf: endDate } })
        .then(({ data: apiData }) => setLlData(prev => ({ ...prev, [tab]: apiData })))
        .catch((e: any) => milikAlert('Not loaded', e?.response?.data?.message ?? 'Failed to load liability subledger.'))
        .finally(() => setLlLoading(false));
    }
  };

  const REPORTS: { key: ActiveReport; label: string; icon: string }[] = [
    { key: 'trialBalance',       label: 'Trial balance',        icon: 'scale-outline'       },
    { key: 'incomeStatement',    label: 'Income statement',     icon: 'trending-up-outline' },
    { key: 'balanceSheet',       label: 'Balance sheet',        icon: 'layers-outline'      },
    { key: 'apAging',            label: 'AP aging (payables)',  icon: 'wallet-outline'      },
    { key: 'liabilitySubledger', label: 'Liability subledger',  icon: 'albums-outline'      },
  ];

  const AGING_BUCKET_LABEL: Record<AgingBucket, string> = {
    current: 'Current', d1_30: '1–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90plus: '90+ days',
  };

  /* ─── AP Aging ─── */
  const renderApAging = () => {
    const ap = data.apAging;
    if (!ap) return null;
    return (
      <View style={styles.report}>
        <StatStrip items={(Object.keys(AGING_BUCKET_LABEL) as AgingBucket[]).map(b => ({ label: AGING_BUCKET_LABEL[b], value: fmtShort(ap.totals?.[b] ?? 0) }))} />
        <TotalLine label="Total outstanding" value={fmt(ap.totals?.total ?? 0)} tone="danger" />
        {(ap.rows ?? []).length === 0 ? (
          <Text style={styles.empty}>Nothing outstanding as of this date.</Text>
        ) : (ap.rows ?? []).map((r, i) => (
          <Line
            key={r.voucherId || i}
            label={r.vendorName || r.landlordName || r.reference}
            sub={[r.propertyName, r.reference, AGING_BUCKET_LABEL[r.bucket]].filter(Boolean).join(' · ')}
            value={fmt(r.amount)}
          />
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
      <View style={styles.report}>
        <View style={styles.chipWrap}>
          {LL_TABS.map(t => <Chip key={t.key} label={t.label} active={llTab === t.key} onPress={() => switchLlTab(t.key)} />)}
        </View>
        {llLoading ? (
          <LoadingFooter visible />
        ) : !ll ? null : (
          <>
            <TotalLine label={ll.accountName || 'Total'} value={fmt(ll.total ?? 0)} />
            {(ll.groups ?? []).length === 0 ? (
              <Text style={styles.empty}>No outstanding balance on this account.</Text>
            ) : !ll.groups[0]?.rows ? (
              // "landlord" tab: groups are flat leaf rows, no nested rows[]
              ll.groups.map((g, i) => <Line key={i} label={g.propertyName || '—'} sub={g.landlordName} value={fmt(g.balance ?? 0)} />)
            ) : (
              ll.groups.map((g, gi) => {
                const key = `ll_${llTab}_${gi}`;
                return (
                  <View key={key}>
                    <GroupHeader label={g.monthLabel || g.propertyName || ''} total={fmtShort(g.subtotal ?? 0)} open={expanded.has(key)} onPress={() => toggleSection(key)} />
                    {expanded.has(key) && (g.rows ?? []).map((r, ri) => (
                      <Line key={ri} label={llRowLabel(r)} sub={llRowSub(r)} value={fmt(llRowAmount(r))} indent />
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
      <View style={styles.report}>
        <Notice
          tone={balanced ? 'success' : 'danger'}
          text={balanced ? 'Balanced: debits equal credits.' : `Out of balance by ${fmt(Math.abs((tb.totals?.debit ?? 0) - (tb.totals?.credit ?? 0)))}.`}
        />
        <View style={styles.tbHead}>
          <Text style={[theme.type.overline, { flex: 1 }]}>Account</Text>
          <Text style={[theme.type.overline, styles.tbNum]}>Debit</Text>
          <Text style={[theme.type.overline, styles.tbNum]}>Credit</Text>
        </View>
        {rows.map((r, i) => (
          <View key={i} style={styles.tbRow}>
            <Text style={styles.tbAcct} numberOfLines={1}>{r.code ? `${r.code} ${r.name}` : r.name}</Text>
            <Text style={[styles.tbVal, styles.tbNum]}>{(r.debit  ?? 0) > 0 ? fmt(r.debit)  : ''}</Text>
            <Text style={[styles.tbVal, styles.tbNum]}>{(r.credit ?? 0) > 0 ? fmt(r.credit) : ''}</Text>
          </View>
        ))}
        <View style={[styles.tbRow, styles.tbTotal]}>
          <Text style={[styles.tbAcct, { fontWeight: '700' }]}>Total</Text>
          <Text style={[styles.tbVal, styles.tbNum, styles.bold]}>{fmt(tb.totals?.debit ?? 0)}</Text>
          <Text style={[styles.tbVal, styles.tbNum, styles.bold]}>{fmt(tb.totals?.credit ?? 0)}</Text>
        </View>
      </View>
    );
  };

  /* ─── Income Statement ─── */
  const renderSections = (sections: Section[], prefix: string) =>
    sections.map((sec, si) => {
      const key = `${prefix}_${si}`;
      return (
        <View key={key}>
          <GroupHeader label={sec.label} total={fmtShort(sec.total)} open={expanded.has(key)} onPress={() => toggleSection(key)} indent />
          {expanded.has(key) && (sec.rows ?? []).map((r, ri) => (
            <Line key={ri} label={r.code ? `${r.code} ${r.name}` : r.name} value={fmt(r.amount)} indent />
          ))}
        </View>
      );
    });

  const renderIncomeStatement = () => {
    const is = data.incomeStatement;
    if (!is) return null;
    const net = is.summary?.netProfit ?? 0;
    return (
      <View style={styles.report}>
        <View style={styles.net}>
          <Text style={theme.type.overline}>{is.summary?.resultLabel ?? (net >= 0 ? 'Net profit' : 'Net loss')}</Text>
          <Text style={[theme.type.amount, { color: net >= 0 ? tones.success.fg : tones.danger.fg }]}>{net >= 0 ? '' : '−'}{fmtShort(Math.abs(net))}</Text>
        </View>
        <GroupHeader label="Income" total={fmtShort(is.income?.total ?? 0)} open={expanded.has('is_income_header')} onPress={() => toggleSection('is_income_header')} />
        {expanded.has('is_income_header') && renderSections(is.income?.sections ?? [], 'is_inc')}
        <GroupHeader label="Expenses" total={fmtShort(is.expenses?.total ?? 0)} open={expanded.has('is_exp_header')} onPress={() => toggleSection('is_exp_header')} />
        {expanded.has('is_exp_header') && renderSections(is.expenses?.sections ?? [], 'is_exp')}
      </View>
    );
  };

  /* ─── Balance Sheet ─── */
  const renderBalanceSheet = () => {
    const bs = data.balanceSheet;
    if (!bs) return null;
    const balanced = bs.summary?.balanced ?? false;
    const parts: { key: string; label: string; total: number; sections: Section[] }[] = [
      { key: 'bs_assets',      label: 'Assets',      total: bs.summary?.totalAssets      ?? 0, sections: bs.assets?.sections      ?? [] },
      { key: 'bs_liabilities', label: 'Liabilities', total: bs.summary?.totalLiabilities ?? 0, sections: bs.liabilities?.sections ?? [] },
      { key: 'bs_equity',      label: 'Equity',      total: bs.summary?.totalEquity      ?? 0, sections: bs.equity?.sections      ?? [] },
    ];
    return (
      <View style={styles.report}>
        <Notice tone={balanced ? 'success' : 'danger'} text={balanced ? 'Assets equal liabilities plus equity.' : 'The balance sheet does not balance.'} />
        <StatStrip items={parts.map(p => ({ label: p.label, value: fmtShort(p.total) }))} />
        {parts.map(p => (
          <View key={p.key}>
            <GroupHeader label={p.label} total={fmtShort(p.total)} open={expanded.has(p.key + '_h')} onPress={() => toggleSection(p.key + '_h')} />
            {expanded.has(p.key + '_h') && renderSections(p.sections, p.key)}
          </View>
        ))}
      </View>
    );
  };

  const periodTone = currentPeriod?.status === 'open' ? 'success' : currentPeriod?.status === 'locked' ? 'danger' : 'warning';

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => active && loadReport(active, true)} tintColor={theme.color.primary} />}
      >
        {/* Accounting period status — awareness only, no close/lock actions here */}
        <Panel
          title="Report period"
          right={currentPeriod ? <StatusPill label={`${currentPeriod.name} · ${currentPeriod.status}`} tone={periodTone} /> : undefined}
        >
          <View style={styles.body}>
            <FieldRow>
              <View style={{ flex: 1 }}><DateField label="From" value={startDate} onChange={setStartDate} required /></View>
              <View style={{ flex: 1 }}><DateField label="To" value={endDate} onChange={setEndDate} required /></View>
            </FieldRow>
            <Text style={styles.hint}>Trial balance and balance sheet use the "To" date as the as-of date.</Text>
          </View>
        </Panel>

        <Panel title="Reports" padded={false}>
          {REPORTS.map((r, i) => {
            const isActive = active === r.key;
            return (
              <View key={r.key}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  leadingIcon={r.icon as any}
                  title={r.label}
                  right={loading && isActive
                    ? <ActivityIndicator size="small" color={theme.color.primary} />
                    : <Ionicons name={isActive ? 'chevron-up' : 'chevron-down'} size={16} color={theme.color.textFaint} />}
                  onPress={() => loadReport(r.key)}
                />
                {isActive && !loading && (
                  r.key === 'trialBalance'    ? renderTrialBalance()    :
                  r.key === 'incomeStatement' ? renderIncomeStatement() :
                  r.key === 'balanceSheet'    ? renderBalanceSheet()    :
                  r.key === 'apAging'         ? renderApAging()         :
                  renderLiabilitySubledger()
                )}
              </View>
            );
          })}
        </Panel>

        {/* AR Aging lives on the PMS side (pms/delinquency) — same report, not duplicated here */}
        <Panel title="Elsewhere" padded={false}>
          <ListRow
            leadingIcon="people-outline"
            title="AR aging (tenant receivables)"
            subtitle="View in Delinquency"
            chevron
            onPress={() => router.push('/pms/delinquency' as any)}
          />
        </Panel>
      </ScrollView>
    </Screen>
  );
}

/** Tappable group header with its total and an expand chevron. */
function GroupHeader({ label, total, open, onPress, indent }: { label: string; total: string; open: boolean; onPress: () => void; indent?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.group, indent && styles.indent, pressed && { backgroundColor: theme.color.pressed }]}>
      <Text style={[styles.groupLbl, indent && { fontWeight: '600' }]} numberOfLines={1}>{label}</Text>
      <Text style={styles.groupTotal}>{total}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.color.textFaint} />
    </Pressable>
  );
}

/** One report line: label, optional detail, right-aligned amount. */
function Line({ label, sub, value, indent }: { label: string; sub?: string | null; value: string; indent?: boolean }) {
  return (
    <View style={[styles.line, indent && styles.indentDeep]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.lineLbl} numberOfLines={1}>{label}</Text>
        {sub ? <Text style={styles.lineSub} numberOfLines={1}>{sub}</Text> : null}
      </View>
      <Text style={styles.lineVal}>{value}</Text>
    </View>
  );
}

function TotalLine({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <View style={styles.totalLine}>
      <Text style={[styles.groupLbl, { flex: 1 }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.groupTotal, tone && { color: tones[tone].fg }]}>{value}</Text>
    </View>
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

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.sm },
  hint:   { fontSize: 12, color: color.textMuted },
  empty:  { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
  bold:   { fontWeight: '800', color: color.text },

  report: { backgroundColor: color.surfaceAlt, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  net:    { alignItems: 'flex-start', gap: 2, paddingVertical: space.xs },

  tbHead:  { flexDirection: 'row', paddingBottom: space.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  tbRow:   { flexDirection: 'row', alignItems: 'center', minHeight: 32, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  tbTotal: { borderBottomWidth: 0, borderTopWidth: 1, borderTopColor: color.border },
  tbAcct:  { flex: 1, fontSize: 12.5, color: color.text, paddingRight: space.sm },
  tbNum:   { width: 96, textAlign: 'right' },
  tbVal:   { fontSize: 12, fontWeight: '600', color: color.textSecondary, fontVariant: ['tabular-nums'] },

  group:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  indent:     { paddingLeft: space.md },
  indentDeep: { paddingLeft: space.xl },
  groupLbl:   { flex: 1, fontSize: 13, fontWeight: '700', color: color.text },
  groupTotal: { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  totalLine:  { flexDirection: 'row', alignItems: 'center', minHeight: 40, borderBottomWidth: 1, borderBottomColor: color.border },
  line:       { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  lineLbl:    { fontSize: 12.5, color: color.text },
  lineSub:    { fontSize: 11, color: color.textMuted, marginTop: 1 },
  lineVal:    { fontSize: 12.5, fontWeight: '600', color: color.text, fontVariant: ['tabular-nums'] },

  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
