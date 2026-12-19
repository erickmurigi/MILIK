import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import type { RootState } from '../../../../redux/store';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, StatStrip, Segmented, ListRow, RowSeparator, IconButton, EmptyState, ErrorState,
  listStyles, longList, milikAlert, theme,
} from '../../../../components/milik';
import { PeriodFilter, FilterRow, filterCell, useReportFilterOptions, optionLabel, monthToDate, type DateRange } from '../../../../components/reports/ReportFilters';
import { fmtMoney, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { PAYMENT_METHOD_LABEL } from '../../../../utils/pmsBilling';
import { fmtPercent, useRememberedReport } from '../../../../utils/collectionReports';
import { buildPmsReportHtml } from '../../../../utils/pmsReportHtml';
import { shareHtmlPdf } from '../../../../utils/pdfActions';
import { companyLogoUri } from '../../../../utils/companyLogo';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useTerms, lower } from '../../../../utils/terms';

// Same source as the web "Rental Collection Report": GET /financial-reports/rental-collection.
// Receipts in the period, with what each was applied to; the summary is the server's own figures.
type Receipt = {
  receiptId: string;
  receiptNumber?: string;
  paymentDate?: string | null;
  paymentMethod?: string;
  cashbook?: string;
  amount: number;
  allocatedAmount: number;
  unappliedAmount: number;
  rentApplied: number;
  utilityApplied: number;
  penaltyApplied: number;
  tenantId?: string;
  tenantName?: string;
  unitNumber?: string;
  propertyId?: string;
  propertyName?: string;
};
type PropertyTotal = {
  propertyId?: string;
  propertyName: string;
  paymentCount: number;
  tenantCount: number;
  totalCollected: number;
  rentApplied: number;
  utilityApplied: number;
  penaltyApplied: number;
  unappliedAmount: number;
};
type Summary = {
  totalCollected?: number;
  operationalCollected?: number;
  allocatedAmount?: number;
  unappliedAmount?: number;
  totalPayments?: number;
  periodInvoiced?: number;
  collectionRate?: number | null;
};
type Report = { summary: Summary; byProperty: PropertyTotal[]; rows: Receipt[] };

type Tab = 'receipts' | 'properties';

const METHOD_OPTIONS = [
  { key: '', label: 'All methods' },
  { key: 'cash', label: 'Cash' },
  { key: 'mobile_money', label: 'Mobile money' },
  { key: 'bank_transfer', label: 'Bank transfer' },
  { key: 'check', label: 'Cheque' },
  { key: 'credit_card', label: 'Card' },
];

// Web formatMethod: the stored value with underscores as spaces.
const methodLabel = (m?: string) => (m ? PAYMENT_METHOD_LABEL[m] ?? m.replace(/_/g, ' ') : 'All methods');
const sumOf = <T,>(list: T[], pick: (r: T) => unknown) => list.reduce((s, r) => s + Number(pick(r) || 0), 0);

export default function RentalCollectionScreen() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canExport = useMemo(() => hasCompanyPermission(user, company, 'financialReports', 'export', 'propertyManagement'), [user, company]);

  const [range, setRange] = useState<DateRange>(monthToDate);
  const [propertyId, setPropertyId] = useState('');
  const [landlordId, setLandlordId] = useState('');
  const [zone, setZone] = useState('');
  const [method, setMethod] = useState('');
  const [view, setView] = useState<Tab>('receipts');
  const [search, setSearch] = useState('');
  const [sharing, setSharing] = useState(false);

  const { properties, landlords, zones } = useReportFilterOptions(T);
  const { startDate: start, endDate: end } = range;

  const fetchReport = useCallback(async (): Promise<Report> => {
    const params: Record<string, string> = { startDate: start, endDate: end };
    if (propertyId) params.propertyId = propertyId;
    else if (landlordId) params.landlordId = landlordId;
    else if (zone) params.zone = zone;
    if (method) params.paymentMethod = method;
    // Same 2-minute allowance as the web: the report reads every receipt in the period.
    const { data } = await api.get('/financial-reports/rental-collection', { params, timeout: 120_000 });
    return {
      summary: data?.summary ?? {},
      byProperty: Array.isArray(data?.byProperty) ? data.byProperty : [],
      rows: Array.isArray(data?.rows) ? data.rows : [],
    };
  }, [start, end, propertyId, landlordId, zone, method]);

  const { data: report, loading, refreshing, error, reload } = useRememberedReport(
    'pms-rental-collection', `${start}|${end}|${propertyId}|${landlordId}|${zone}|${method}`, fetchReport, 'Could not load the rent collection report.',
  );

  // Property, landlord and zone narrow the same thing, so choosing one clears the others.
  const pickProperty = useCallback((k: string) => { setPropertyId(k); if (k) { setZone(''); setLandlordId(''); } }, []);
  const pickLandlord = useCallback((k: string) => { setLandlordId(k); if (k) { setZone(''); setPropertyId(''); } }, []);
  const pickZone = useCallback((k: string) => { setZone(k); if (k) { setPropertyId(''); setLandlordId(''); } }, []);

  const q = search.trim().toLowerCase();
  const receipts = useMemo(() => {
    const rows = report?.rows ?? [];
    if (!q) return rows;
    return rows.filter(r => [r.tenantName, r.receiptNumber, r.unitNumber, r.propertyName].join(' ').toLowerCase().includes(q));
  }, [report, q]);
  const byProperty = useMemo(() => {
    const rows = report?.byProperty ?? [];
    return q ? rows.filter(p => (p.propertyName || '').toLowerCase().includes(q)) : rows;
  }, [report, q]);

  const summary = useMemo<Summary>(() => report?.summary ?? {}, [report]);
  const receiptCount = Number(summary.totalPayments || report?.rows.length || 0);

  const onShare = useCallback(async () => {
    if (!report || sharing) return;
    setSharing(true);
    try {
      // The web printout: receipts grouped by property, each closed with its subtotal, then the grand total.
      const groups = new Map<string, { name: string; rows: Receipt[] }>();
      for (const r of report.rows) {
        const key = String(r.propertyId || r.propertyName || 'Unknown');
        if (!groups.has(key)) groups.set(key, { name: r.propertyName || 'Unknown', rows: [] });
        groups.get(key)!.rows.push(r);
      }
      const tenantsByProperty = new Map(report.byProperty.map(p => [String(p.propertyName), p.tenantCount]));
      const money = (list: Receipt[]) => [
        fmtMoney(sumOf(list, r => r.amount)),
        fmtMoney(sumOf(list, r => r.allocatedAmount)),
        fmtMoney(sumOf(list, r => r.rentApplied)),
        fmtMoney(sumOf(list, r => r.utilityApplied)),
        fmtMoney(sumOf(list, r => r.penaltyApplied)),
        fmtMoney(sumOf(list, r => r.unappliedAmount)),
      ];
      const html = buildPmsReportHtml({
        companyName: company?.companyName || 'Milik',
        logoUrl: companyLogoUri(company?.logo),
        title: 'Rental Collection Report',
        subtitle: `Receipts by ${lower(T.property)} — ${fmtDate(start)} to ${fmtDate(end)}`,
        filters: ([
          [T.property, optionLabel(properties, propertyId)],
          [T.landlord, optionLabel(landlords, landlordId)],
          ['Zone', zone],
          ['Method', optionLabel(METHOD_OPTIONS, method)],
        ] as [string, string][]).filter(([, v]) => v),
        summary: [
          ['Op. Income', fmtMoney(summary.operationalCollected ?? summary.totalCollected)],
          ['Total Collected', fmtMoney(summary.totalCollected)],
          ['Allocated', fmtMoney(summary.allocatedAmount)],
          ['Unapplied', fmtMoney(summary.unappliedAmount)],
          ['Receipts', String(receiptCount)],
          ['Collection Rate', fmtPercent(summary.collectionRate)],
        ],
        tables: [{
          columns: [
            { label: 'Date' }, { label: 'Receipt #' }, { label: T.tenant }, { label: T.unit }, { label: 'Method' },
            { label: 'Collected', align: 'right' }, { label: 'Allocated', align: 'right' }, { label: 'Rent', align: 'right' },
            { label: T.utilities, align: 'right' }, { label: 'Penalty', align: 'right' }, { label: 'Unapplied', align: 'right' },
          ],
          groups: [...groups.values()].map(g => {
            const tc = tenantsByProperty.get(String(g.name));
            return {
              name: g.name,
              meta: `${g.rows.length} receipt${g.rows.length !== 1 ? 's' : ''}${tc ? `  ·  ${tc} ${lower(tc !== 1 ? T.tenants : T.tenant)}` : ''}`,
              rows: g.rows.map(r => [
                r.paymentDate ? fmtDate(r.paymentDate) : '—', r.receiptNumber || '—', r.tenantName || '—', r.unitNumber || '—',
                methodLabel(r.paymentMethod), ...money([r]),
              ]),
              subtotal: ['Subtotal', '', '', '', '', ...money(g.rows)],
            };
          }),
          totals: [`GRAND TOTAL — ${report.rows.length} receipts`, '', '', '', '', ...money(report.rows)],
          empty: 'No receipts found for the selected filters.',
        }],
      });
      await shareHtmlPdf(html, `Rental-collection-${start}-to-${end}.pdf`);
    } catch (err) {
      milikAlert('Could not share report', apiError(err, 'Failed to prepare the report PDF.'));
    } finally {
      setSharing(false);
    }
  }, [report, sharing, company, T, start, end, summary, receiptCount, properties, propertyId, landlords, landlordId, zone, method]);

  const renderReceipt = useCallback(({ item: r }: { item: Receipt }) => (
    <ListRow
      title={r.tenantName || 'Unknown tenant'}
      subtitle={[fmtDate(r.paymentDate), r.receiptNumber, r.unitNumber, methodLabel(r.paymentMethod)].filter(Boolean).join(' · ')}
      amount={fmtMoney(r.amount)}
      amountTone="success"
      statusLabel={r.unappliedAmount > 0 ? `Unapplied ${fmtMoney(r.unappliedAmount)}` : undefined}
      statusTone="warning"
      onPress={r.tenantId ? () => router.push(`/pms/tenants/${r.tenantId}` as any) : undefined}
    />
  ), [router]);

  const renderProperty = useCallback(({ item: p }: { item: PropertyTotal }) => (
    <ListRow
      title={p.propertyName || 'Unknown property'}
      subtitle={`${p.paymentCount} receipt${p.paymentCount !== 1 ? 's' : ''} · ${p.tenantCount} ${lower(p.tenantCount !== 1 ? T.tenants : T.tenant)} · Rent ${fmtMoney(p.rentApplied)}`}
      amount={fmtMoney(p.totalCollected)}
      amountTone="success"
      statusLabel={p.unappliedAmount > 0 ? `Unapplied ${fmtMoney(p.unappliedAmount)}` : undefined}
      statusTone="warning"
      chevron={!!p.propertyId}
      // Narrow the report to this property and show its receipts.
      onPress={p.propertyId ? () => { pickProperty(String(p.propertyId)); setView('receipts'); } : undefined}
    />
  ), [T, pickProperty]);

  const filtered = !!(q || propertyId || landlordId || zone || method);
  const listCommon = {
    ItemSeparatorComponent: RowSeparator,
    contentContainerStyle: listStyles.contentNoFab,
    keyboardShouldPersistTaps: 'handled' as const,
    refreshControl: <RefreshControl refreshing={refreshing} onRefresh={() => reload('refresh')} tintColor={theme.color.primary} />,
    ListHeaderComponent: error ? <ErrorBanner message={error} onRetry={() => reload('refresh')} /> : null,
    ListEmptyComponent: (
      <EmptyState
        icon={filtered ? 'search-outline' : 'cash-outline'}
        title={filtered ? 'No matches' : 'No receipts'}
        message={filtered ? 'Nothing matches the current filters.' : 'No receipts were recorded in this period.'}
      />
    ),
    ...longList,
  };

  return (
    <Screen>
      <PeriodFilter value={range} onChange={setRange} />
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder={`${T.tenant}, receipt or ${lower(T.unit)}`}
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
      <FilterRow>
        <DropdownFilter title="Zone" value={zone} options={zones} onChange={pickZone} style={filterCell} />
        <DropdownFilter title="Method" value={method} options={METHOD_OPTIONS} onChange={setMethod} style={filterCell} />
      </FilterRow>
      <StatStrip items={[
        { label: 'Collected', value: fmtMoney(summary.totalCollected), tone: 'success' },
        { label: 'Invoiced', value: fmtMoney(summary.periodInvoiced) },
        { label: 'Collection', value: fmtPercent(summary.collectionRate) },
      ]} />
      <StatStrip items={[
        { label: 'Op. income', value: fmtMoney(summary.operationalCollected ?? summary.totalCollected) },
        { label: 'Unapplied', value: fmtMoney(summary.unappliedAmount), tone: Number(summary.unappliedAmount) > 0 ? 'warning' : undefined },
        { label: 'Receipts', value: String(receiptCount) },
      ]} />
      <Segmented<Tab>
        items={[{ key: 'receipts', label: `Receipts${q ? ` (${receipts.length})` : ''}` }, { key: 'properties', label: `By ${lower(T.property)}` }]}
        value={view}
        onChange={setView}
      />

      {loading ? (
        <MilikLoader fullscreen />
      ) : error && !report ? (
        <ErrorState message={error} onRetry={() => reload('initial')} />
      ) : view === 'receipts' ? (
        <FlatList data={receipts} keyExtractor={(r, i) => r.receiptId || String(i)} renderItem={renderReceipt} {...listCommon} />
      ) : (
        <FlatList data={byProperty} keyExtractor={(p, i) => String(p.propertyId || p.propertyName || i)} renderItem={renderProperty} {...listCommon} />
      )}
    </Screen>
  );
}
