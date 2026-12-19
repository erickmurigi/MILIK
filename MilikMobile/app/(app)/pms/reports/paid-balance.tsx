import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ActivityIndicator, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import type { RootState } from '../../../../redux/store';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, StatStrip, FilterTabs, ListRow, RowSeparator, IconButton, EmptyState, ErrorState,
  listStyles, longList, milikAlert, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { PeriodFilter, FilterRow, filterCell, useReportFilterOptions, optionLabel, monthToDate, type DateRange } from '../../../../components/reports/ReportFilters';
import { fmtMoney, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { fmtPercent, useRememberedReport } from '../../../../utils/collectionReports';
import { buildPmsReportHtml } from '../../../../utils/pmsReportHtml';
import { shareHtmlPdf } from '../../../../utils/pdfActions';
import { companyLogoUri } from '../../../../utils/companyLogo';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useTerms, lower } from '../../../../utils/terms';

// Same source as the web "Paid & Balance Report": GET /financial-reports/tenant-paid-balance.
// One row per tenant (all units combined); every derived column uses the web's formulas.
type Status = 'owing' | 'credit' | 'settled';
type Row = {
  tenantId: string;
  tenantName: string;
  unitNumber?: string;
  propertyId?: string;
  propertyName?: string;
  balBF?: number;
  previousArrearsRent?: number;
  previousArrearsUtility?: number;
  previousArrearsPenalty?: number;
  previousArrearsDeposit?: number;
  previousArrearsOther?: number;
  totalInvoiced?: number;
  rentInvoiced?: number;
  utilityInvoiced?: number;
  penaltyInvoiced?: number;
  depositInvoiced?: number;
  otherInvoiced?: number;
  rentBalance?: number;
  utilityBalance?: number;
  penaltyBalance?: number;
  depositBalance?: number;
  otherBalance?: number;
  periodReceiptTotal?: number;
  netBalance?: number;
  oldestDueDate?: string | null;
  status: Status;
};
type Report = { rows: Row[] };

/** A row with the web's derived columns worked out once. */
type Enriched = Row & { _balBF: number; _otherExpd: number; _rentPaid: number; _otherPaid: number; _totalPaid: number; _cf: number };

const STATUS_LABEL: Record<Status, string> = { owing: 'Arrears', credit: 'Overpaid', settled: 'Settled' };
const STATUS_TONE: Record<Status, Tone> = { owing: 'danger', credit: 'success', settled: 'neutral' };
type StatusFilter = 'all' | Status;

const n = (v: unknown) => Number(v || 0);
// The web PaidBalanceReport formulas, unchanged.
const calcOtherExpd = (r: Row) => n(r.utilityInvoiced) + n(r.penaltyInvoiced) + n(r.depositInvoiced) + n(r.otherInvoiced);
const calcRentPaid = (r: Row) => Math.max(0, n(r.previousArrearsRent) + n(r.rentInvoiced) - n(r.rentBalance));
const calcOtherPaid = (r: Row) => {
  const prior = n(r.previousArrearsUtility) + n(r.previousArrearsPenalty) + n(r.previousArrearsDeposit) + n(r.previousArrearsOther);
  const outstanding = n(r.utilityBalance) + n(r.penaltyBalance) + n(r.depositBalance) + n(r.otherBalance);
  return Math.max(0, prior + calcOtherExpd(r) - outstanding);
};
const enrich = (r: Row): Enriched => ({
  ...r,
  _balBF: n(r.balBF),
  _otherExpd: calcOtherExpd(r),
  _rentPaid: calcRentPaid(r),
  _otherPaid: calcOtherPaid(r),
  _totalPaid: n(r.periodReceiptTotal), // gross cash in the period: B/F + charged − paid = C/F
  _cf: n(r.netBalance),
});
const sum = (rows: Enriched[], pick: (r: Enriched) => number) => rows.reduce((s, r) => s + pick(r), 0);
const balTone = (v: number): Tone | undefined => (v > 0.009 ? 'danger' : v < -0.009 ? 'success' : undefined);

export default function PaidBalanceScreen() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canExport = useMemo(() => hasCompanyPermission(user, company, 'financialReports', 'export', 'propertyManagement'), [user, company]);

  const [range, setRange] = useState<DateRange>(monthToDate);
  const [propertyId, setPropertyId] = useState('');
  const [landlordId, setLandlordId] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [sharing, setSharing] = useState(false);

  const { properties, landlords } = useReportFilterOptions(T);
  const { startDate: start, endDate: end } = range;
  // Property and landlord narrow the same thing, so choosing one clears the other.
  const pickProperty = useCallback((k: string) => { setPropertyId(k); if (k) setLandlordId(''); }, []);
  const pickLandlord = useCallback((k: string) => { setLandlordId(k); if (k) setPropertyId(''); }, []);

  // Status and search are applied on the phone, so switching them needs no new request.
  const fetchReport = useCallback(async (): Promise<Report> => {
    const params: Record<string, string> = { startDate: start, asOfDate: end };
    if (propertyId) params.propertyId = propertyId;
    else if (landlordId) params.landlordId = landlordId;
    const { data } = await api.get('/financial-reports/tenant-paid-balance', { params, timeout: 120_000 });
    return { rows: Array.isArray(data?.rows) ? data.rows : [] };
  }, [start, end, propertyId, landlordId]);

  const { data: report, loading, refreshing, error, reload } = useRememberedReport(
    'pms-paid-balance', `${start}|${end}|${propertyId}|${landlordId}`, fetchReport, 'Could not load the paid & balance report.',
  );

  const all = useMemo(() => (report?.rows ?? []).map(enrich), [report]);
  const counts = useMemo(() => {
    const c = { owing: 0, credit: 0, settled: 0 };
    for (const r of all) if (r.status in c) c[r.status] += 1;
    return c;
  }, [all]);
  const byStatus = useMemo(() => (status === 'all' ? all : all.filter(r => r.status === status)), [all, status]);
  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () => (q ? byStatus.filter(r => [r.tenantName, r.propertyName, r.unitNumber].join(' ').toLowerCase().includes(q)) : byStatus),
    [byStatus, q],
  );

  // The web grand-total row, over the rows on screen.
  const totals = useMemo(() => ({
    bf: sum(visible, r => r._balBF),
    rent: sum(visible, r => n(r.rentInvoiced)),
    other: sum(visible, r => r._otherExpd),
    invoiced: sum(visible, r => n(r.totalInvoiced)),
    rentPaid: sum(visible, r => r._rentPaid),
    otherPaid: sum(visible, r => r._otherPaid),
    paid: sum(visible, r => r._totalPaid),
    cf: sum(visible, r => r._cf),
  }), [visible]);
  // Web settlement rate: settled ÷ tenants in the loaded (status-filtered) report.
  const settlementRate = byStatus.length ? (byStatus.filter(r => r.status === 'settled').length / byStatus.length) * 100 : null;

  const onShare = useCallback(async () => {
    if (!report || sharing) return;
    setSharing(true);
    try {
      const dash = (v: number) => (v === 0 ? '—' : fmtMoney(v));
      const bf = (v: number) => (v !== 0 ? fmtMoney(v) : '—');
      const groups = new Map<string, { name: string; rows: Enriched[] }>();
      for (const r of visible) {
        const key = String(r.propertyId || r.propertyName || 'Unknown');
        if (!groups.has(key)) groups.set(key, { name: r.propertyName || 'Unknown Property', rows: [] });
        groups.get(key)!.rows.push(r);
      }
      const money = (rows: Enriched[]) => [
        bf(sum(rows, r => r._balBF)), fmtMoney(sum(rows, r => n(r.rentInvoiced))), dash(sum(rows, r => r._otherExpd)),
        fmtMoney(sum(rows, r => r._rentPaid)), dash(sum(rows, r => r._otherPaid)), fmtMoney(sum(rows, r => r._totalPaid)),
        fmtMoney(sum(rows, r => r._cf)),
      ];
      const owing = visible.filter(r => r.status === 'owing').sort((a, b) => b._cf - a._cf);
      const credit = visible.filter(r => r.status === 'credit').sort((a, b) => a._cf - b._cf);
      const html = buildPmsReportHtml({
        companyName: company?.companyName || 'Milik',
        logoUrl: companyLogoUri(company?.logo),
        title: 'Paid & Balance Report',
        subtitle: `${T.tenant} receivables — ${fmtDate(start)} – ${fmtDate(end)}`,
        filters: ([
          [T.property, optionLabel(properties, propertyId)],
          [T.landlord, optionLabel(landlords, landlordId)],
        ] as [string, string][]).filter(([, v]) => v),
        summary: [
          ['Invoiced', fmtMoney(totals.invoiced)],
          ['Paid', fmtMoney(totals.paid)],
          ['Net Balance', fmtMoney(totals.cf)],
          ['Arrears', String(owing.length)],
          ['Overpaid', String(credit.length)],
          ['Settled', String(visible.length - owing.length - credit.length)],
          ['Settlement Rate', fmtPercent(settlementRate)],
          ['Largest Debtor', owing[0] ? `${owing[0].tenantName} (${fmtMoney(owing[0]._cf)})` : '—'],
          ['Largest Credit', credit[0] ? `${credit[0].tenantName} (${fmtMoney(Math.abs(credit[0]._cf))})` : '—'],
          [T.tenants, String(visible.length)],
        ],
        tables: [{
          columns: [
            { label: T.tenant }, { label: T.unit }, { label: 'BAL B/F', align: 'right' }, { label: 'Rent', align: 'right' },
            { label: "Other Exp'd", align: 'right' }, { label: 'Rent Paid', align: 'right' }, { label: 'Others Paid', align: 'right' },
            { label: 'Total Paid', align: 'right' }, { label: 'BAL C/F', align: 'right' }, { label: 'Oldest Due' }, { label: 'Status' },
          ],
          groups: [...groups.values()].map(g => {
            const stats = (['owing', 'credit', 'settled'] as Status[])
              .map(st => { const c = g.rows.filter(r => r.status === st).length; return c ? `${c} ${STATUS_LABEL[st]}` : ''; })
              .filter(Boolean);
            return {
              name: g.name,
              meta: [`${g.rows.length} unit${g.rows.length !== 1 ? 's' : ''}`, ...stats].join('  ·  '),
              rows: g.rows.map(r => [
                r.tenantName || '—', r.unitNumber || '—', ...money([r]),
                r.oldestDueDate ? fmtDate(r.oldestDueDate) : '—', STATUS_LABEL[r.status] ?? r.status ?? '—',
              ]),
              subtotal: ['Subtotal', '', ...money(g.rows), '', ''],
            };
          }),
          totals: ['GRAND TOTAL', `${visible.length} ${lower(T.tenants)}`, ...money(visible), '', ''],
          empty: `No ${lower(T.tenants)} matched the selected filters.`,
        }],
      });
      await shareHtmlPdf(html, `Paid-balance-${start}-to-${end}.pdf`);
    } catch (err) {
      milikAlert('Could not share report', apiError(err, 'Failed to prepare the report PDF.'));
    } finally {
      setSharing(false);
    }
  }, [report, sharing, visible, company, T, start, end, totals, settlementRate, properties, propertyId, landlords, landlordId]);

  const renderItem = useCallback(({ item: r }: { item: Enriched }) => (
    <ListRow
      title={r.tenantName || 'Unknown tenant'}
      subtitle={[
        r.unitNumber,
        propertyId ? null : r.propertyName,
        `Paid ${fmtMoney(r._totalPaid)}`,
        r.status === 'owing' && r.oldestDueDate ? `since ${fmtDate(r.oldestDueDate)}` : null,
      ].filter(Boolean).join(' · ')}
      amount={fmtMoney(r._cf)}
      amountTone={balTone(r._cf)}
      statusLabel={STATUS_LABEL[r.status] ?? r.status}
      statusTone={STATUS_TONE[r.status] ?? 'neutral'}
      onPress={r.tenantId ? () => router.push(`/pms/tenants/${r.tenantId}` as any) : undefined}
    />
  ), [router, propertyId]);

  const tabs = useMemo(() => [
    { key: 'all', label: 'All', count: all.length },
    { key: 'owing', label: STATUS_LABEL.owing, count: counts.owing },
    { key: 'credit', label: STATUS_LABEL.credit, count: counts.credit },
    { key: 'settled', label: STATUS_LABEL.settled, count: counts.settled },
  ], [all.length, counts]);

  const filtered = !!(q || status !== 'all' || propertyId || landlordId);

  return (
    <Screen>
      <PeriodFilter value={range} onChange={setRange} />
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder={`${T.tenant}, ${lower(T.property)} or ${lower(T.unit)}`}
        right={canExport ? (
          sharing
            ? <ActivityIndicator size="small" color={theme.color.primary} />
            : <IconButton icon="share-outline" label="Share PDF" onPress={onShare} />
        ) : undefined}
      />
      <FilterRow>
        <DropdownFilter title={T.property} value={propertyId} options={properties} onChange={pickProperty} style={filterCell} />
        <DropdownFilter title={T.landlord} value={landlordId} options={landlords} onChange={pickLandlord} style={filterCell} />
      </FilterRow>
      <StatStrip items={[
        { label: 'Billed', value: fmtMoney(totals.invoiced) },
        { label: 'Paid', value: fmtMoney(totals.paid), tone: 'success' },
        { label: 'Balance C/F', value: fmtMoney(totals.cf), tone: balTone(totals.cf) },
      ]} />
      <Text style={styles.caption} numberOfLines={1}>
        B/F {fmtMoney(totals.bf)} · Rent {fmtMoney(totals.rent)} · Other {fmtMoney(totals.other)} · Settled {fmtPercent(settlementRate)}
      </Text>
      <FilterTabs items={tabs} value={status} onChange={k => setStatus(k as StatusFilter)} />

      {loading ? (
        <MilikLoader fullscreen />
      ) : error && !report ? (
        <ErrorState message={error} onRetry={() => reload('initial')} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(r, i) => r.tenantId || String(i)}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => reload('refresh')} tintColor={theme.color.primary} />}
          ListHeaderComponent={error ? <ErrorBanner message={error} onRetry={() => reload('refresh')} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon={filtered ? 'search-outline' : 'wallet-outline'}
              title={filtered ? 'No matches' : `No ${lower(T.tenants)}`}
              message={filtered ? `No ${lower(T.tenants)} match the current filters.` : `No active ${lower(T.tenants)} for this period.`}
            />
          }
          {...longList}
        />
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  caption: {
    fontSize: 11.5, color: color.textMuted, fontVariant: ['tabular-nums'],
    paddingHorizontal: space.lg, paddingVertical: 6, backgroundColor: color.surface,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border,
  },
});
