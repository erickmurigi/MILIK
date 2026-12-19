import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';
import api from '../../../../services/api';
import { listMemory } from '../../../../services/memory';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, Section, StatStrip, ListRow, RowSeparator, KeyValue, Button, Notice, EmptyState, ErrorState, theme,
} from '../../../../components/milik';
import { milikAlert } from '../../../../components/milik/dialog';
import { PeriodFilter, FilterRow, filterCell, useReportFilterOptions, optionLabel, monthToDate, periodLabel, type DateRange } from '../../../../components/reports/ReportFilters';
import { apiError, fmtKES, fmtMoney, fmtNumber, fmtDate } from '../../../../utils/pmsFormat';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useTerms, lower } from '../../../../utils/terms';
import { shareHtmlPdf, printHtml } from '../../../../utils/pdfActions';
import { buildPmsReportHtml } from '../../../../utils/pmsReportHtml';
import { companyLogoUri } from '../../../../utils/companyLogo';

// Same source as the web "Income & Expense Summary" (PropertyIncomeSummaryReport.jsx):
// GET /financial-reports/property-income-summary?startDate&endDate[&propertyId]. Every figure is the server's.
type PropertyRow = {
  propertyId?: string | null;
  propertyName?: string;
  rentInvoiced?: number;
  utilitiesInvoiced?: number;
  totalInvoiced?: number;
  totalCollected?: number;
  expenses?: Record<string, number>;
  totalExpenses?: number;
  glAdjustmentIncome?: number;
  netIncome?: number;
  collectionRate?: number | null;
};
type Summary = {
  totalInvoiced?: number; totalCollected?: number; totalExpenses?: number; totalGlAdjustments?: number;
  netIncome?: number; collectionRate?: number | null; propertyCount?: number;
};
type ExpenseCategory = { category: string; total: number; count: number };
type Report = { summary: Summary; byProperty: PropertyRow[]; expensesByCategory: ExpenseCategory[] };

// Web formatPercent: up to one decimal, em dash when there is nothing to divide by.
const pct = (v?: number | null) => (v === null || v === undefined ? '—' : `${fmtNumber(v, 1)}%`);
// Web formatCategory + CSS capitalize.
const category = (v?: string) => (v ? String(v).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
const netTone = (v?: number) => (Number(v || 0) >= 0 ? 'success' as const : 'danger' as const);
const rowKey = (r: PropertyRow) => String(r.propertyId || r.propertyName || 'unknown');

export default function PropertyIncomeReport() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canExport = hasCompanyPermission(user, company, 'financialReports', 'export', 'propertyManagement')
    || hasCompanyPermission(user, company, 'financialReports', 'export', 'accounts');
  const canOpenProperty = hasCompanyPermission(user, company, 'properties', 'view', 'propertyManagement');

  const [range, setRange] = useState<DateRange>(monthToDate);
  const [propertyId, setPropertyId] = useState('');
  const [landlordId, setLandlordId] = useState('');
  const { properties: propertyOptions, landlords } = useReportFilterOptions(T);
  // Property and landlord narrow the same thing, so choosing one clears the other.
  const pickProperty = useCallback((k: string) => { setPropertyId(k); if (k) setLandlordId(''); }, []);
  const pickLandlord = useCallback((k: string) => { setLandlordId(k); if (k) setPropertyId(''); }, []);
  const memKey = listMemory.key('pms-property-income', `${range.startDate}|${range.endDate}|${propertyId}|${landlordId}`);
  const [report, setReport] = useState<Report | null>(() => listMemory.read<Report>(memKey) ?? null);
  const [loading, setLoading] = useState(!report);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pdfBusy, setPdfBusy] = useState<'share' | 'print' | null>(null);
  const reqRef = useRef(0);

  const badRange = !range.startDate || !range.endDate || range.startDate > range.endDate;

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (badRange) return;
    const id = ++reqRef.current;
    const cached = listMemory.read<Report>(memKey);
    if (mode === 'refresh') setRefreshing(true);
    else if (cached) setReport(cached); // instant on revisit, then refreshed quietly
    else { setReport(null); setLoading(true); } // new filters: don't show the old figures under them
    try {
      const params: Record<string, string> = { startDate: range.startDate, endDate: range.endDate };
      if (propertyId) params.propertyId = propertyId;
      else if (landlordId) params.landlordId = landlordId;
      // Same 2-minute allowance as the web call.
      const { data } = await api.get('/financial-reports/property-income-summary', { params, timeout: 120_000 });
      if (id !== reqRef.current) return;
      const next: Report = {
        summary: data?.summary ?? {},
        byProperty: Array.isArray(data?.byProperty) ? data.byProperty : [],
        expensesByCategory: Array.isArray(data?.expensesByCategory) ? data.expensesByCategory : [],
      };
      listMemory.save(memKey, next);
      setReport(next);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(apiError(err, `Could not load the ${lower(T.property)} income summary.`));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [badRange, memKey, range.startDate, range.endDate, propertyId, landlordId, T.property]);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => report?.byProperty ?? [], [report]);
  const summary = useMemo<Summary>(() => report?.summary ?? {}, [report]);
  const categories = useMemo(() => report?.expensesByCategory ?? [], [report]);
  // Rent / utility totals: the server's when it sends them, otherwise summed from the rows (older servers).
  const totals = useMemo(() => {
    const s = summary as Summary & { totalRentInvoiced?: number; totalUtilitiesInvoiced?: number };
    if (s.totalRentInvoiced !== undefined) return { rent: Number(s.totalRentInvoiced || 0), utilities: Number(s.totalUtilitiesInvoiced || 0) };
    return rows.reduce(
      (t, r) => ({ rent: t.rent + Number(r.rentInvoiced || 0), utilities: t.utilities + Number(r.utilitiesInvoiced || 0) }),
      { rent: 0, utilities: 0 },
    );
  }, [rows, summary]);

  const propertyName = optionLabel(propertyOptions, propertyId);
  const landlordName = optionLabel(landlords, landlordId);

  const toggle = useCallback((k: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  }), []);

  // PDF: same content as the web printout (summary, insights, per-property table, expenses by category).
  const reportHtml = useCallback(() => {
    const totalInvoiced = Number(summary.totalInvoiced || 0);
    const top = [...rows].sort((a, b) => Number(b.netIncome || 0) - Number(a.netIncome || 0))[0];
    const topCat = categories[0];
    const notes = [
      totalInvoiced > 0
        ? `${fmtKES(summary.totalCollected)} collected against ${fmtKES(totalInvoiced)} invoiced, a collection rate of ${pct(summary.collectionRate)}.`
        : 'No invoices raised in the selected period.',
      top ? `${top.propertyName || `Top ${lower(T.property)}`} returned the best net income at ${fmtKES(top.netIncome)}.` : `No ${lower(T.property)} income data for the selected period.`,
      topCat ? `${category(topCat.category)} is the largest expense category at ${fmtKES(topCat.total)} across ${topCat.count} transaction(s).` : 'No expense records in the selected period.',
    ];
    const tone = (v?: number) => ({ text: fmtMoney(v), tone: Number(v || 0) >= 0 ? 'pos' as const : 'neg' as const });
    return buildPmsReportHtml({
      companyName: company?.companyName || company?.name || 'Milik',
      logoUrl: companyLogoUri(company?.logo),
      title: 'Income & Expense Summary',
      subtitle: `${fmtDate(`${range.startDate}T00:00:00`)} to ${fmtDate(`${range.endDate}T00:00:00`)}`,
      filters: landlordId
        ? [[T.landlord, landlordName || `Selected ${lower(T.landlord)}`]]
        : [[T.property, propertyId ? propertyName || `Selected ${lower(T.property)}` : `All ${lower(T.properties)}`]],
      summary: [
        ['Total invoiced', fmtKES(summary.totalInvoiced)],
        ['Total collected', fmtKES(summary.totalCollected)],
        ['Total expenses', fmtKES(summary.totalExpenses)],
        ['Net income (cash)', fmtKES(summary.netIncome)],
        ['Collection rate', pct(summary.collectionRate)],
        [T.properties, String(summary.propertyCount || 0)],
      ],
      notes,
      tables: [
        {
          heading: `Income & expenses by ${lower(T.property)}`,
          columns: [{ label: T.property }, { label: 'Rent', align: 'right' }, { label: 'Utilities', align: 'right' },
            { label: 'Invoiced', align: 'right' }, { label: 'Collected', align: 'right' }, { label: 'Expenses', align: 'right' },
            { label: 'Net income', align: 'right' }, { label: 'Coll. %', align: 'right' }],
          rows: rows.map((r) => [
            { text: r.propertyName || '—', bold: true }, fmtMoney(r.rentInvoiced), fmtMoney(r.utilitiesInvoiced), fmtMoney(r.totalInvoiced),
            fmtMoney(r.totalCollected), fmtMoney(r.totalExpenses), tone(r.netIncome), pct(r.collectionRate),
          ]),
          totals: ['TOTAL', fmtMoney(totals.rent), fmtMoney(totals.utilities), fmtMoney(summary.totalInvoiced), fmtMoney(summary.totalCollected),
            fmtMoney(summary.totalExpenses), fmtMoney(summary.netIncome), pct(summary.collectionRate)],
        },
        ...(categories.length ? [{
          heading: 'Expenses by category',
          columns: [{ label: 'Category' }, { label: 'Total', align: 'right' as const }, { label: 'Transactions', align: 'right' as const }],
          rows: categories.map((c) => [category(c.category), fmtMoney(c.total), String(c.count)]),
          totals: ['TOTAL', fmtMoney(categories.reduce((s, c) => s + Number(c.total || 0), 0)), String(categories.reduce((s, c) => s + Number(c.count || 0), 0))],
        }] : []),
      ],
    });
  }, [company, range, propertyId, propertyName, landlordId, landlordName, rows, summary, categories, totals, T]);

  const pdfName = `Income-Summary_${range.startDate}_to_${range.endDate}.pdf`;
  const runPdf = useCallback(async (kind: 'share' | 'print') => {
    if (pdfBusy) return;
    setPdfBusy(kind);
    try {
      if (kind === 'share') await shareHtmlPdf(reportHtml(), pdfName);
      else await printHtml(reportHtml());
    } catch (err) {
      milikAlert(`Could not ${kind} the report`, apiError(err, 'Failed to prepare the report PDF.'));
    } finally { setPdfBusy(null); }
  }, [pdfBusy, reportHtml, pdfName]);

  return (
    <Screen>
      <PeriodFilter value={range} onChange={setRange} />
      <FilterRow>
        <DropdownFilter title={T.property} value={propertyId} options={propertyOptions} onChange={pickProperty} style={filterCell} />
        <DropdownFilter title={T.landlord} value={landlordId} options={landlords} onChange={pickLandlord} style={filterCell} />
      </FilterRow>
      <StatStrip items={[
        { label: 'Invoiced', value: fmtMoney(summary.totalInvoiced) },
        { label: 'Collected', value: fmtMoney(summary.totalCollected), tone: 'success' },
        { label: 'Net income', value: fmtMoney(summary.netIncome), tone: netTone(summary.netIncome) },
      ]} />

      {badRange ? (
        <View style={styles.pad}><Notice tone="warning" text="Pick a start date on or before the end date." /></View>
      ) : loading && !report ? (
        <MilikLoader fullscreen />
      ) : error && !report ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          {error ? <View style={styles.bleed}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

          <Section title="Summary" right={<Text style={styles.caption}>{periodLabel(range)}</Text>}>
            <KeyValue label="Rent invoiced" value={fmtKES(totals.rent)} />
            <KeyValue label="Utilities invoiced" value={fmtKES(totals.utilities)} />
            <KeyValue label="Total invoiced" value={fmtKES(summary.totalInvoiced)} />
            <KeyValue label="Collected" value={fmtKES(summary.totalCollected)} tone="success" />
            <KeyValue label="Collection rate" value={pct(summary.collectionRate)} />
            <KeyValue label="Expenses" value={fmtKES(summary.totalExpenses)} tone="danger" />
            {Number(summary.totalGlAdjustments || 0) !== 0
              ? <KeyValue label="Journal adjustments" value={fmtKES(summary.totalGlAdjustments)} /> : null}
            <KeyValue label="Net income (cash)" value={fmtKES(summary.netIncome)} tone={netTone(summary.netIncome)} strong last />
          </Section>

          {rows.length === 0 ? (
            <EmptyState icon="business-outline" title="No data" message="No data found for the selected filters." />
          ) : (
            <Section title={`By ${lower(T.property)} · ${rows.length}`} padded={false}>
              {rows.map((r, i) => {
                const k = rowKey(r);
                const open = expanded.has(k);
                const cats = Object.entries(r.expenses ?? {}).filter(([, v]) => Number(v) !== 0);
                return (
                  <View key={k}>
                    {i > 0 ? <RowSeparator /> : null}
                    <ListRow
                      title={r.propertyName || `Unknown ${lower(T.property)}`}
                      subtitle={`Collected ${fmtMoney(r.totalCollected)} of ${fmtMoney(r.totalInvoiced)} · ${pct(r.collectionRate)}`}
                      amount={fmtKES(r.netIncome)}
                      amountTone={netTone(r.netIncome)}
                      right={<Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.color.textFaint} />}
                      onPress={() => toggle(k)}
                    />
                    {open ? (
                      <View style={styles.detail}>
                        <KeyValue label="Rent invoiced" value={fmtKES(r.rentInvoiced)} />
                        <KeyValue label="Utilities invoiced" value={fmtKES(r.utilitiesInvoiced)} />
                        <KeyValue label="Total invoiced" value={fmtKES(r.totalInvoiced)} />
                        <KeyValue label="Collected" value={fmtKES(r.totalCollected)} tone="success" />
                        <KeyValue label="Collection rate" value={pct(r.collectionRate)} />
                        <KeyValue label="Expenses" value={fmtKES(r.totalExpenses)} tone="danger" />
                        {cats.map(([c, v]) => <KeyValue key={c} label={`  · ${category(c)}`} value={fmtMoney(v)} />)}
                        {Number(r.glAdjustmentIncome || 0) !== 0
                          ? <KeyValue label="Journal adjustments" value={fmtKES(r.glAdjustmentIncome)} /> : null}
                        <KeyValue label="Net income (cash)" value={fmtKES(r.netIncome)} tone={netTone(r.netIncome)} strong last={!(canOpenProperty && r.propertyId)} />
                        {canOpenProperty && r.propertyId ? (
                          <KeyValue label={`Open ${lower(T.property)}`} value=" " onPress={() => router.push(`/pms/properties/${r.propertyId}` as any)} last />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Section>
          )}

          {categories.length > 0 ? (
            <Section title="Expenses by category" padded={false}>
              <View style={styles.detailPlain}>
                {categories.map((c, i) => (
                  <KeyValue key={c.category} label={`${category(c.category)} · ${c.count}`} value={fmtKES(c.total)} tone="danger" last={i === categories.length - 1} />
                ))}
              </View>
            </Section>
          ) : null}

          {canExport ? (
            <View style={styles.actions}>
              <Button title="Share PDF" icon="share-outline" variant="outline" compact flex loading={pdfBusy === 'share'} disabled={!!pdfBusy} onPress={() => runPdf('share')} />
              <Button title="Print" icon="print-outline" variant="outline" compact flex loading={pdfBusy === 'print'} disabled={!!pdfBusy} onPress={() => runPdf('print')} />
            </View>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  pad:           { padding: space.lg },
  scroll:        { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  bleed:         { marginHorizontal: -space.lg },
  caption:       { fontSize: 12, color: color.textMuted },
  detail:        { backgroundColor: color.surfaceAlt, paddingHorizontal: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  detailPlain:   { paddingHorizontal: space.lg },
  actions:       { flexDirection: 'row', gap: space.sm },
});
