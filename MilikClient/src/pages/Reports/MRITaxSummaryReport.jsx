import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTabState } from '../../hooks/useTabState';
import { useDispatch, useSelector } from 'react-redux';
import AppSelect from '../../components/common/AppSelect';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import ListToolbar from '../../components/common/ListToolbar';
import MilikTable from '../../components/common/MilikTable';
import { selectCurrentUser, selectCurrentCompany, selectAllProperties } from '../../redux/selectors';
import { getMRITaxSummaryReport } from '../../redux/apiCalls';
import { getProperties } from '../../redux/propertyRedux';
import { useEntityCache } from '../../hooks/useEntityCache';
import { FaFileDownload, FaPrint, FaSyncAlt } from 'react-icons/fa';
import useDebounce from '../../hooks/useDebounce';
import { toast } from 'react-toastify';
import { hasCompanyPermission } from '../../utils/permissions';
import { isSelfManagingLandlordCompany } from '../../utils/companyModules';
import { fmtDate } from '../../utils/dates';
import { formatMoney } from '../../utils/money';
import { useTerms } from '../../hooks/useTerm';
import printTabularList from '../../utils/printList';

// Builds the YYYY-MM-DD string from local date components, not toISOString() (which converts to
// UTC first — local midnight shifts back to the previous day in any timezone ahead of UTC).
const toDateInputValue = (value) => {
  const d = new Date(value);
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const MRITaxSummaryReport = () => {
  const dispatch = useDispatch();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const canExportReports = hasCompanyPermission(currentUser || {}, currentCompany, "financialReports", "export", ["accounts", "propertyManagement"]);
  const properties = useSelector(selectAllProperties);

  const isLandlordMode = isSelfManagingLandlordCompany(currentCompany || currentUser?.company);

  const businessId = currentCompany?._id || currentUser?.company?._id || currentUser?.company || '';
  const companyName = currentCompany?.name
    || currentCompany?.companyName
    || currentCompany?.businessName
    || currentUser?.company?.name
    || 'Milik';

  const currentYear = new Date().getFullYear();

  const [loading, setLoading] = useState(false);
  const filtersInitialized = useRef(false);
  const [filters, setFilters] = useTabState("/reports/mri-tax-summary:filters", () => ({
    startDate: toDateInputValue(new Date(currentYear, 0, 1)),
    endDate: toDateInputValue(new Date(currentYear, 11, 31)),
    propertyId: '',
  }));
  const setFilter = (key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const [report, setReport] = useState({ summary: {}, byProperty: [], byMonth: [], mriRate: 0.075 });

  const { property: termProperty } = useTerms("property");

  // Stable option array — avoids busting AppSelect's internal useMemo on every render
  const propertyOptions = useMemo(() => properties.map((p) => ({ value: p._id, label: p.propertyName || p.name })), [properties]);

  const { propertiesLoaded } = useEntityCache(businessId);
  useEffect(() => {
    if (!businessId) return;
    // Property filter dropdown only — reuse a fresh company-wide list if one is in the store.
    if (!propertiesLoaded) dispatch(getProperties({ business: businessId }));
  }, [businessId, dispatch]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadReportRef = useRef(null);
  const loadReportReqRef = useRef(0);
  const loadReport = useCallback(async () => {
    if (!businessId) return;
    const requestId = ++loadReportReqRef.current;
    setLoading(true);
    try {
      const data = await getMRITaxSummaryReport({ business: businessId, ...filters });
      if (requestId !== loadReportReqRef.current) return; // superseded by a newer request
      setReport({
        summary: data?.summary || {},
        byProperty: Array.isArray(data?.byProperty) ? data.byProperty : [],
        byMonth: Array.isArray(data?.byMonth) ? data.byMonth : [],
        mriRate: data?.mriRate ?? 0.075,
      });
    } catch (error) {
      toast.error(error?.response?.data?.error || error?.response?.data?.message || 'Failed to load MRI tax summary.');
    } finally {
      if (requestId === loadReportReqRef.current) setLoading(false);
    }
  }, [businessId, filters.startDate, filters.endDate, filters.propertyId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (businessId) loadReport();
  }, [businessId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadReportRef.current = loadReport; }, [loadReport]);

  const debouncedTrigger = useDebounce(`${filters.startDate}|${filters.endDate}|${filters.propertyId}`, 500);
  useEffect(() => {
    if (!filtersInitialized.current) { filtersInitialized.current = true; return; }
    loadReportRef.current();
  }, [debouncedTrigger]);

  const summary = report.summary || {};
  const mriRatePercent = Math.round((report.mriRate || 0.075) * 100);
  const printGeneratedAt = useMemo(() => new Date().toLocaleString(), [report, filters]);

  const handleExportCSV = () => {
    if (!canExportReports) {
      toast.warning ? toast.warning('No export permission') : toast.error('No export permission');
      return;
    }
    const propHeader = [termProperty, 'Gross Rent', `MRI Tax (${mriRatePercent}%)`];
    const propRows = (report.byProperty || []).map((row) => [
      row.propertyName || '',
      row.grossRent || 0,
      row.mriTax || 0,
    ]);
    const monthHeader = ['Month', 'Gross Rent', `MRI Tax (${mriRatePercent}%)`];
    const monthRows = (report.byMonth || []).map((row) => [
      `${MONTH_NAMES[(row.month || 1) - 1]} ${row.year}`,
      row.grossRent || 0,
      row.mriTax || 0,
    ]);

    const lines = [
      'PROPERTY SUMMARY',
      propHeader.map((c) => `"${c}"`).join(','),
      ...propRows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')),
      '',
      'MONTHLY BREAKDOWN',
      monthHeader.map((c) => `"${c}"`).join(','),
      ...monthRows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mri_tax_summary_${filters.startDate}_to_${filters.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = useCallback(() => {
    if (!canExportReports) { toast.error('No print permission'); return; }
    const sm = report.summary || {};
    const byProperty = report.byProperty || [];
    const byMonth = report.byMonth || [];
    const printTitle = isLandlordMode ? 'Rental Income Tax (MRI)' : 'MRI Tax Summary';
    const totalGross = formatMoney(sm.totalGrossRent);
    const totalTax = formatMoney(sm.totalMriTax);
    const printed = printTabularList({
      title: printTitle,
      subtitle: `Residential Rental Income — ${mriRatePercent}% flat rate · Period: ${fmtDate(filters.startDate)} to ${fmtDate(filters.endDate)}`,
      company: currentCompany,
      orientation: 'portrait',
      columns: [],
      sections: [
        {
          heading: `By ${termProperty}`,
          columns: [
            { label: termProperty, value: (r) => r.propertyName || '—' },
            { label: 'Gross Rent', align: 'right', value: (r) => formatMoney(r.grossRent) },
            { label: `MRI Tax (${mriRatePercent}%)`, align: 'right', value: (r) => formatMoney(r.mriTax), bold: true },
          ],
          rows: byProperty,
          totalsRow: ['TOTAL', totalGross, totalTax],
        },
        {
          heading: 'Monthly Breakdown',
          columns: [
            { label: 'Month', value: (r) => `${MONTH_NAMES[(r.month || 1) - 1]} ${r.year}` },
            { label: 'Gross Rent', align: 'right', value: (r) => formatMoney(r.grossRent) },
            { label: `MRI Tax (${mriRatePercent}%)`, align: 'right', value: (r) => formatMoney(r.mriTax), bold: true },
          ],
          rows: byMonth,
          totalsRow: ['TOTAL', totalGross, totalTax],
        },
      ],
      summaryItems: [
        ['Total Gross Rent', totalGross],
        [`Total MRI Tax (${mriRatePercent}%)`, totalTax],
        ['Properties', String(byProperty.length)],
      ],
      notes: [`MRI tax is computed at ${mriRatePercent}% on gross residential rent as per Kenya Revenue Authority guidelines. This report is for informational purposes and should be reviewed alongside official KRA submissions.`],
    });
    if (!printed) toast.error('Pop-up blocked — allow pop-ups for this site to print');
  }, [canExportReports, currentCompany, report, isLandlordMode, mriRatePercent, filters.startDate, filters.endDate, termProperty]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="print-only-wrapper">
        <style>{`
          @page { size: A4 portrait; margin: 14mm; }
          .mri-print-shell { font-family: 'Nunito Sans', Arial, sans-serif; color: #0f172a; }
          .mri-print-header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px; }
          .mri-print-brand { font-size: 9px; text-transform: uppercase; letter-spacing: 0.14em; color: #0B3B2E; font-weight: 800; }
          .mri-print-title { margin: 2px 0 4px; font-size: 20px; font-weight: 900; color: #0f172a; }
          .mri-print-subtitle { margin: 0; font-size: 10px; line-height: 1.45; color: #475569; max-width: 500px; }
          .mri-print-meta { text-align: right; font-size: 10px; color: #475569; }
          .mri-print-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
          .mri-print-metric { border: 1px solid #dbe2ea; border-radius: 10px; background: #f8fafc; padding: 10px 12px; }
          .mri-print-label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.14em; color: #64748b; font-weight: 800; }
          .mri-print-value { margin-top: 5px; font-size: 16px; font-weight: 900; color: #0f172a; }
          .mri-print-section { margin-top: 16px; }
          .mri-print-section-title { margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: #0B3B2E; font-weight: 900; }
          .mri-print-table { width: 100%; border-collapse: collapse; font-size: 10px; }
          .mri-print-table th, .mri-print-table td { border: 1px solid #dbe2ea; padding: 6px 8px; }
          .mri-print-table thead th { background: #edf4f0; color: #0B3B2E; font-size: 9px; text-transform: uppercase; letter-spacing: 0.12em; text-align: left; }
          .mri-print-table tbody tr:nth-child(even) { background: #fafafa; }
          .text-right { text-align: right; }
          .text-orange { color: #c2410c; font-weight: 800; }
          .text-emerald { color: #047857; font-weight: 800; }
          .mri-disclaimer { margin-top: 20px; border-left: 4px solid #f59e0b; background: #fffbeb; border-radius: 8px; padding: 10px 12px; font-size: 9px; line-height: 1.55; color: #78350f; }
        `}</style>

        <div className="mri-print-shell">
          <div className="mri-print-header">
            <div>
              <div className="mri-print-brand">{companyName}</div>
              <h1 className="mri-print-title">{isLandlordMode ? 'Rental Income Tax (MRI)' : 'MRI Tax Summary'}</h1>
              <p className="mri-print-subtitle">
                Residential Rental Income (MRI) tax summary — {mriRatePercent}% flat rate on gross rent collected.
                Period: {fmtDate(filters.startDate)} to {fmtDate(filters.endDate)}.
              </p>
            </div>
            <div className="mri-print-meta">
              <div><strong>Generated:</strong> {printGeneratedAt}</div>
              <div><strong>Prepared by:</strong> {[currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(' ') || currentUser?.email || 'Milik Admin'}</div>
            </div>
          </div>

          <div className="mri-print-grid">
            {[
              { label: 'Gross Rent Collected', value: formatMoney(summary.grossRent) },
              { label: `MRI Tax (${mriRatePercent}%)`, value: formatMoney(summary.mriTax) },
              { label: 'Properties', value: summary.propertyCount || 0 },
            ].map((card) => (
              <div key={card.label} className="mri-print-metric">
                <div className="mri-print-label">{card.label}</div>
                <div className="mri-print-value">{card.value}</div>
              </div>
            ))}
          </div>

          <div className="mri-print-section">
            <h2 className="mri-print-section-title">By {termProperty}</h2>
            <table className="mri-print-table">
              <thead>
                <tr>
                  <th>{termProperty}</th>
                  <th className="text-right">Gross Rent</th>
                  <th className="text-right">MRI Tax ({mriRatePercent}%)</th>
                </tr>
              </thead>
              <tbody>
                {(report.byProperty || []).length === 0 ? (
                  <tr><td colSpan={3}>No data for selected period.</td></tr>
                ) : (report.byProperty || []).map((row) => (
                  <tr key={row.propertyId || row.propertyName}>
                    <td>{row.propertyName}</td>
                    <td className="text-right text-emerald">{formatMoney(row.grossRent)}</td>
                    <td className="text-right text-orange">{formatMoney(row.mriTax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mri-print-section">
            <h2 className="mri-print-section-title">Monthly Breakdown</h2>
            <table className="mri-print-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="text-right">Gross Rent</th>
                  <th className="text-right">MRI Tax ({mriRatePercent}%)</th>
                </tr>
              </thead>
              <tbody>
                {(report.byMonth || []).length === 0 ? (
                  <tr><td colSpan={3}>No monthly data.</td></tr>
                ) : (report.byMonth || []).map((row) => (
                  <tr key={row.monthKey || `${row.year}-${row.month}`}>
                    <td>{MONTH_NAMES[(row.month || 1) - 1]} {row.year}</td>
                    <td className="text-right text-emerald">{formatMoney(row.grossRent)}</td>
                    <td className="text-right text-orange">{formatMoney(row.mriTax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mri-disclaimer">
            <strong>Disclaimer:</strong> This report is generated from payment records in the MILIK system and is for reference purposes only.
            The {mriRatePercent}% MRI rate applies to gross rental income as stipulated under the Kenya Income Tax Act (Residential Rental Income Tax).
            Consult a qualified tax advisor before filing your returns.
          </div>
        </div>
      </div>

      <div className="no-print milik-report-page flex h-full min-h-0 flex-col overflow-hidden bg-slate-100 p-1.5">
        <style>{`
          .milik-report-page select:focus, .milik-report-page input:focus { border-color: #f45b0b; box-shadow: 0 0 0 1px rgba(244, 91, 11, 0.45); outline: none; }
        `}</style>

        <div className="mx-auto flex w-full max-w-none min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">

            {/* Filter bar */}
            <ListToolbar>
              <ListToolbar.Input type="date" width="w-32" value={filters.startDate} onChange={setFilter("startDate")} />
              <ListToolbar.Input type="date" width="w-32" value={filters.endDate} onChange={setFilter("endDate")} />
              <AppSelect
                value={filters.propertyId}
                onChange={(v) => setFilters((prev) => ({ ...prev, propertyId: v ?? '' }))}
                options={propertyOptions}
                placeholder={`All ${termProperty}s`}
                searchable
                clearable
                compact
                className="shrink-0 w-40"
              />
              <div className="ml-auto flex shrink-0 items-center gap-0.5">
                <ListToolbar.Button icon={FaFileDownload} variant="outline" onClick={handleExportCSV} disabled={!canExportReports}>Export CSV</ListToolbar.Button>
                <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint} disabled={!canExportReports}>Print</ListToolbar.Button>
                <ListToolbar.Button variant="outline" onClick={loadReport}>
                  <FaSyncAlt size={7} className={loading ? 'animate-spin' : ''} /> Refresh
                </ListToolbar.Button>
              </div>
            </ListToolbar>

            {/* Info banner */}
            <div className="flex-shrink-0 border-b border-amber-100 bg-amber-50 px-3 py-2 text-[10px] text-amber-800">
              <strong>Kenya Residential Rental Income (MRI) Tax:</strong> {mriRatePercent}% flat rate on gross rent collected, paid monthly to KRA. This report uses confirmed receipts from the selected period. Consult your tax advisor before filing.
            </div>

            {/* Tables */}
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden bg-white p-1.5">
              <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden md:flex-row">

                {/* By property */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex-shrink-0 bg-[#0B3B2E] px-2 py-1.5 text-xs font-bold text-white">By {termProperty}</div>
                  <MilikTable
                    columns={[
                      { label: termProperty },
                      { label: "Gross Rent" },
                      { label: `MRI Tax (${mriRatePercent}%)` },
                    ]}
                    rows={report.byProperty || []}
                    rowKey={(row) => row.propertyId || row.propertyName}
                    loading={loading}
                    empty="No data for selected period."
                    renderRow={(row) => (
                      <>
                        <td className="px-2 py-1 border-r border-gray-100 font-semibold text-slate-900">{row.propertyName}</td>
                        <td className="px-2 py-1 border-r border-gray-100 font-semibold text-emerald-700">{formatMoney(row.grossRent)}</td>
                        <td className="px-2 py-1 font-semibold text-orange-700">{formatMoney(row.mriTax)}</td>
                      </>
                    )}
                  />
                </div>

                {/* By month */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex-shrink-0 bg-[#0B3B2E] px-2 py-1.5 text-xs font-bold text-white">Monthly Breakdown</div>
                  <MilikTable
                    columns={[
                      { label: "Month" },
                      { label: "Gross Rent" },
                      { label: "MRI Tax" },
                    ]}
                    rows={report.byMonth || []}
                    rowKey={(row) => row.monthKey || `${row.year}-${row.month}`}
                    loading={loading}
                    empty="No monthly data."
                    renderFooter={(report.byMonth || []).length > 0 ? () => (
                      <>
                        <td className="px-2 py-1.5 text-slate-900">Total</td>
                        <td className="px-2 py-1.5 text-emerald-700">{formatMoney(summary.grossRent)}</td>
                        <td className="px-2 py-1.5 text-orange-700">{formatMoney(summary.mriTax)}</td>
                      </>
                    ) : undefined}
                    renderRow={(row) => (
                      <>
                        <td className="px-2 py-1 border-r border-gray-100 font-semibold text-slate-900">{MONTH_NAMES[(row.month || 1) - 1]} {row.year}</td>
                        <td className="px-2 py-1 border-r border-gray-100 font-semibold text-emerald-700">{formatMoney(row.grossRent)}</td>
                        <td className="px-2 py-1 font-semibold text-orange-700">{formatMoney(row.mriTax)}</td>
                      </>
                    )}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
};

export default MRITaxSummaryReport;
