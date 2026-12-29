import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTabState } from '../../hooks/useTabState';
import { useLocation } from "react-router-dom";
import { useEntityCache } from '../../hooks/useEntityCache';
import { useDispatch, useSelector } from 'react-redux';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import ListToolbar from '../../components/common/ListToolbar';
import { selectCurrentUser, selectCurrentCompany, selectAllProperties, selectAllTenants, selectAllLandlords } from '../../redux/selectors';
import { getLandlords, getRentalCollectionReport } from '../../redux/apiCalls';
import { getProperties } from '../../redux/propertyRedux';
import { getTenants } from '../../redux/tenantsRedux';
import { FaFileDownload, FaPrint, FaRedoAlt, FaSyncAlt } from 'react-icons/fa';
import useDebounce from '../../hooks/useDebounce';
import { toast } from 'react-toastify';
import { hasCompanyPermission } from '../../utils/permissions';
import { buildTenantOption } from '../../utils/tenantUtils';
import { isSelfManagingLandlordCompany } from '../../utils/companyModules';
import AppSelect from '../../components/common/AppSelect';
import { adminRequests } from '../../utils/requestMethods';
import { fmtDate } from '../../utils/dates';
import { formatMoney } from '../../utils/money';
import { useStaleRows, STALE_BODY_CLASS } from '../../hooks/useStaleRows';
import TableProgressBar from '../../components/common/TableProgressBar';
import { useTerms } from '../../hooks/useTerm';
import printTabularList from '../../utils/printList';
import MilikLoader from "../../components/common/MilikLoader";

const formatPercent = (value) => (value === null || value === undefined ? '—' : `${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);
// Builds the YYYY-MM-DD string from local date components, not toISOString() (which converts to
// UTC first — local midnight shifts back to the previous day in any timezone ahead of UTC).
const toDateInputValue = (value) => {
  const d = new Date(value);
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const formatMethod = (value) => (value ? String(value).replace(/_/g, ' ') : 'All methods');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map((label, i) => ({ value: String(i + 1), label }));

// Module-scope — stable reference avoids busting AppSelect's internal useMemo every render
const PAYMENT_METHOD_OPTIONS = [
  { value: "cash",          label: "Cash" },
  { value: "mobile_money",  label: "Mobile money" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "check",         label: "Cheque" },
  { value: "credit_card",   label: "Card" },
];

const RentalCollectionReport = () => {
  const dispatch = useDispatch();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const { tenant: termTenant, tenants: termTenants, unit: termUnit, property: termProperty, landlord: termLandlord } = useTerms("tenant", "tenants", "unit", "units", "property", "properties", "landlord");
  const canExportReports = hasCompanyPermission(currentUser || {}, currentCompany, "financialReports", "export", ["accounts", "propertyManagement"]);
  const properties = useSelector(selectAllProperties);
  const tenants = useSelector(selectAllTenants);
  const landlords = useSelector(selectAllLandlords);

  const businessId = currentCompany?._id || currentUser?.company?._id || currentUser?.company || '';
  const { propertiesLoaded, tenantsLoaded, landlordsLoaded } = useEntityCache(businessId);
  const isLandlordMode = isSelfManagingLandlordCompany(currentCompany || currentUser?.company);

  const [loading, setLoading] = useState(false);
  const filtersInitialized = useRef(false);
  const [zoneOptions, setZoneOptions] = useState([]);
  // Rendered under more than one route; keying tab state by the actual route keeps each tab separate
  // and lets closing a tab clear its own state.
  const { pathname: tabRoute } = useLocation();
  const [filters, setFilters] = useTabState(`${tabRoute}:filters`, () => ({
    startDate: toDateInputValue(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    endDate: toDateInputValue(new Date()),
    propertyId: '', tenantId: '', unitId: '', landlordId: '',
    paymentMethod: '', cashbook: '', zone: '',
  }));
  const setFilter = (key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const resetFilters = () => {
    setFilters({
      startDate: toDateInputValue(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
      endDate: toDateInputValue(new Date()),
      propertyId: '', tenantId: '', unitId: '', landlordId: '',
      paymentMethod: '', cashbook: '', zone: '',
    });
  };
  const [report, setReport] = useState({ summary: {}, byProperty: [], rows: [], allUtilityTypes: [] });
  // loading without blanking: filter changes keep the last rows faded until the new ones arrive
  const { stale, showSpinner, spinnerVisible } = useStaleRows(report.rows, loading);

  useEffect(() => {
    if (!businessId) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: businessId }));
    if (!tenantsLoaded) dispatch(getTenants({ business: businessId }));
    if (!isLandlordMode && !landlordsLoaded) dispatch(getLandlords({ company: businessId }));
  }, [businessId, isLandlordMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    adminRequests.get('/zones', { params: { limit: 500, isActive: 'true' } })
      .then((res) => setZoneOptions((res.data?.zones || []).map((z) => ({ value: z.name, label: z.name }))))
      .catch(() => {});
  }, []);

  const loadReportRef = useRef(null);
  const loadReportReqRef = useRef(0);
  const loadReport = useCallback(async (signal, filterOverrides = {}) => {
    if (!businessId) return;
    const requestId = ++loadReportReqRef.current;
    setLoading(true);
    try {
      const data = await getRentalCollectionReport({ business: businessId, ...filters, ...filterOverrides }, signal);
      if (requestId !== loadReportReqRef.current) return; // superseded by a newer request
      if (signal?.aborted) return;
      setReport({
        summary: data?.summary || {},
        byProperty: Array.isArray(data?.byProperty) ? data.byProperty : [],
        rows: Array.isArray(data?.rows) ? data.rows : [],
        allUtilityTypes: Array.isArray(data?.allUtilityTypes) ? data.allUtilityTypes : [],
      });
    } catch (error) {
      if (error?.name === 'CanceledError' || error?.name === 'AbortError') return;
      toast.error(error?.response?.data?.error || error?.response?.data?.message || 'Failed to load rental collection report.');
    } finally {
      if (requestId === loadReportReqRef.current) if (!signal?.aborted) setLoading(false);
    }
  }, [businessId, filters]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!businessId) return;
    const controller = new AbortController();
    loadReport(controller.signal);
    return () => controller.abort();
  }, [businessId]);

  useEffect(() => { loadReportRef.current = loadReport; }, [loadReport]);

  const debouncedTrigger = useDebounce(
    `${filters.startDate}|${filters.endDate}|${filters.propertyId}|${filters.tenantId}|${filters.unitId}|${filters.landlordId}|${filters.paymentMethod}|${filters.cashbook}|${filters.zone}`,
    500
  );
  useEffect(() => {
    if (!filtersInitialized.current) { filtersInitialized.current = true; return; }
    const controller = new AbortController();
    loadReportRef.current(controller.signal);
    return () => controller.abort();
  }, [debouncedTrigger]);

  const units = useMemo(() => {
    return tenants
      .filter((t) => !filters.tenantId || String(t?._id) === String(filters.tenantId))
      .map((t) => { const u = t?.unit || {}; return { _id: u?._id || u, unitNumber: u?.unitNumber || u?.name || 'Unit' }; })
      .filter((u, idx, arr) => u._id && arr.findIndex((e) => String(e._id) === String(u._id)) === idx);
  }, [tenants, filters.tenantId]);

  // Stable option arrays — avoids busting AppSelect's internal useMemo on every render
  const propertyOptions = useMemo(() => properties.map((p) => ({ value: p._id, label: p.propertyName || p.name })), [properties]);
  const tenantOptions   = useMemo(() => tenants.map((t) => buildTenantOption(t)), [tenants]);
  const unitOptions     = useMemo(() => units.map((u) => ({ value: u._id, label: u.unitNumber })), [units]);
  const landlordOptions = useMemo(() => landlords.map((l) => ({ value: l._id, label: l.landlordName || l.name })), [landlords]);

  const summary = report.summary || {};
  const allUtilityTypes = report.allUtilityTypes || [];
  const hasUtilityBreakdown = allUtilityTypes.length > 0;


  const detailGroups = useMemo(() => {
    const groups = new Map();
    for (const row of (report.rows || [])) {
      const key = String(row.propertyId || row.propertyName || 'Unknown');
      if (!groups.has(key)) groups.set(key, { propertyId: key, propertyName: row.propertyName || 'Unknown Property', rows: [] });
      groups.get(key).rows.push(row);
    }
    return [...groups.values()];
  }, [report.rows]);


  // ── Month / Year period selector ──────────────────────────────────────────
  const yearOptions = useMemo(() => { const y = new Date().getFullYear(); return [y + 1, y, y - 1, y - 2, y - 3].map(String); }, []);
  // Stable option objects — avoids busting AppSelect's internal useMemo every render
  const yearSelectOptions = useMemo(() => yearOptions.map((y) => ({ value: y, label: y })), [yearOptions]);
  const { selMonth, selYear } = useMemo(() => {
    const fallbackYear = String(new Date().getFullYear());
    if (!filters.startDate) return { selMonth: null, selYear: fallbackYear };
    const s = new Date(filters.startDate + 'T00:00:00');
    const lastDay = new Date(s.getFullYear(), s.getMonth() + 1, 0);
    const expectedEnd = `${s.getFullYear()}-${String(s.getMonth()+1).padStart(2,'0')}-${String(lastDay.getDate()).padStart(2,'0')}`;
    if (filters.startDate.endsWith('-01') && filters.endDate === expectedEnd) {
      return { selMonth: String(s.getMonth() + 1), selYear: String(s.getFullYear()) };
    }
    return { selMonth: null, selYear: String(s.getFullYear()) };
  }, [filters.startDate, filters.endDate]);
  const applyMonthYear = (month, year) => {
    const m = Number(month); const y = Number(year);
    if (!m || !y) return;
    const lastDay = new Date(y, m, 0).getDate();
    const startDate = `${y}-${String(m).padStart(2,'0')}-01`;
    const endDate = `${y}-${String(m).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
    setFilters(prev => ({ ...prev, startDate, endDate }));
    loadReport(undefined, { startDate, endDate });
  };

  const handleExportCSV = () => {
    if (!canExportReports) { toast.error("You do not have permission to export reports"); return; }
    const utCols = hasUtilityBreakdown ? allUtilityTypes : ['Utility Applied'];
    const header = ['Date', 'Receipt #', termProperty, termTenant, termUnit, 'Method', 'Collected', 'Allocated', 'Rent Applied', ...utCols, 'Penalty Applied', 'Unapplied', 'Cashbook'];
    const rows = (report.rows || []).map((row) => [
      row.paymentDate ? new Date(row.paymentDate).toLocaleDateString() : '',
      row.receiptNumber || '', row.propertyName || '', row.tenantName || '', row.unitNumber || '',
      row.paymentMethod || '', row.amount || 0, row.allocatedAmount || 0, row.rentApplied || 0,
      ...(hasUtilityBreakdown ? allUtilityTypes.map((ut) => row.utilityBreakdown?.[ut] || 0) : [row.utilityApplied || 0]),
      row.penaltyApplied || 0, row.unappliedAmount || 0, row.cashbook || '',
    ]);
    const csv = [header, ...rows].map((line) => line.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `rental_collection_${filters.startDate}_to_${filters.endDate}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };

  const handlePrint = useCallback(() => {
    if (!canExportReports) { toast.error("You do not have permission to print reports"); return; }

    const rows = Array.isArray(report.rows) ? report.rows : [];
    const byProp = Array.isArray(report.byProperty) ? report.byProperty : [];
    const utTypes = allUtilityTypes;
    const hasUt = utTypes.length > 0;
    const sumOf = (list, pick) => list.reduce((s, r) => s + Number(pick(r) || 0), 0);
    const tenantCountByProperty = new Map(byProp.map((p) => [String(p.propertyName), p.tenantCount]));

    // Receipts grouped by property, each group closed with its subtotal
    const pGroups = new Map();
    rows.forEach((r) => {
      const key = String(r.propertyId || r.propertyName || 'Unknown');
      if (!pGroups.has(key)) pGroups.set(key, { name: r.propertyName || 'Unknown', rows: [] });
      pGroups.get(key).rows.push(r);
    });

    // Cells after the first five columns: Collected, Allocated, Rent, utilities..., Penalty, Unapplied, Cashbook
    const moneyCells = (list) => [
      formatMoney(sumOf(list, (r) => r.amount)),
      formatMoney(sumOf(list, (r) => r.allocatedAmount)),
      formatMoney(sumOf(list, (r) => r.rentApplied)),
      ...(hasUt ? utTypes.map((ut) => formatMoney(sumOf(list, (r) => r.utilityBreakdown?.[ut]))) : [formatMoney(sumOf(list, (r) => r.utilityApplied))]),
      formatMoney(sumOf(list, (r) => r.penaltyApplied)),
      formatMoney(sumOf(list, (r) => r.unappliedAmount)),
      '',
    ];

    const printRows = [];
    for (const g of pGroups.values()) {
      const tenantCount = tenantCountByProperty.get(String(g.name));
      printRows.push({
        __group: g.name,
        meta: `${g.rows.length} receipt${g.rows.length !== 1 ? 's' : ''}${tenantCount ? `  ·  ${tenantCount} ${tenantCount !== 1 ? termTenants.toLowerCase() : termTenant.toLowerCase()}` : ''}`,
      });
      printRows.push(...g.rows);
      printRows.push({ __subtotal: ['Subtotal', '', '', '', '', ...moneyCells(g.rows)] });
    }

    const amountCol = (label, value, extra = {}) => ({ label, align: 'right', value, ...extra });
    const columns = [
      { label: 'Date', value: (r) => (r.paymentDate ? fmtDate(r.paymentDate) : '—') },
      { label: 'Receipt #', value: (r) => r.receiptNumber || '—' },
      { label: termTenant, value: (r) => r.tenantName || '—', bold: true },
      { label: termUnit, value: (r) => r.unitNumber || '—' },
      { label: 'Method', value: (r) => formatMethod(r.paymentMethod) },
      amountCol('Collected', (r) => formatMoney(r.amount), { tone: () => 'pos' }),
      amountCol('Allocated', (r) => formatMoney(r.allocatedAmount)),
      amountCol('Rent', (r) => formatMoney(r.rentApplied)),
      ...(hasUt
        ? utTypes.map((ut) => amountCol(ut, (r) => formatMoney(r.utilityBreakdown?.[ut] || 0)))
        : [amountCol('Utilities', (r) => formatMoney(r.utilityApplied))]),
      amountCol('Penalty', (r) => formatMoney(r.penaltyApplied)),
      amountCol('Unapplied', (r) => formatMoney(r.unappliedAmount), { tone: (r) => (Number(r.unappliedAmount || 0) > 0 ? 'neg' : '') }),
      { label: 'Cashbook', value: (r) => r.cashbook || '—' },
    ];

    const printed = printTabularList({
      title: 'Rental Collection Report',
      subtitle: `Receipts by ${termProperty.toLowerCase()} — ${fmtDate(filters.startDate)} to ${fmtDate(filters.endDate)}`,
      company: currentCompany,
      columns,
      rows: printRows,
      summaryItems: [
        ['Op. Income', formatMoney(summary.operationalCollected ?? summary.totalCollected)],
        ['Total Collected', formatMoney(summary.totalCollected)],
        ['Allocated', formatMoney(summary.allocatedAmount)],
        ['Unapplied', formatMoney(summary.unappliedAmount)],
        ['Receipts', String(Number(summary.totalPayments || rows.length))],
        ['Collection Rate', formatPercent(summary.collectionRate)],
      ],
      totalsRow: [`GRAND TOTAL — ${rows.length} receipts`, '', '', '', '', ...moneyCells(rows)],
      sections: byProp.length > 0 ? [{
        heading: `Collection Summary by ${termProperty}`,
        columns: [
          { label: termProperty, value: (r) => r.propertyName, bold: true },
          { label: 'Receipts', align: 'right', value: (r) => r.paymentCount },
          { label: termTenants, align: 'right', value: (r) => r.tenantCount },
          { label: 'Collected', align: 'right', value: (r) => formatMoney(r.totalCollected), tone: () => 'pos' },
          { label: 'Rent', align: 'right', value: (r) => formatMoney(r.rentApplied) },
          ...(hasUt
            ? utTypes.map((ut) => amountCol(ut, (r) => formatMoney(r.utilityBreakdown?.[ut] || 0)))
            : [amountCol('Utilities', (r) => formatMoney(r.utilityApplied))]),
          amountCol('Penalty', (r) => formatMoney(r.penaltyApplied)),
          amountCol('Unapplied', (r) => formatMoney(r.unappliedAmount), { tone: (r) => (Number(r.unappliedAmount || 0) > 0 ? 'neg' : '') }),
        ],
        rows: byProp,
        totalsRow: [
          'TOTAL',
          String(sumOf(byProp, (r) => r.paymentCount)),
          '',
          formatMoney(sumOf(byProp, (r) => r.totalCollected)),
          formatMoney(sumOf(byProp, (r) => r.rentApplied)),
          ...(hasUt ? utTypes.map((ut) => formatMoney(sumOf(byProp, (r) => r.utilityBreakdown?.[ut]))) : [formatMoney(sumOf(byProp, (r) => r.utilityApplied))]),
          formatMoney(sumOf(byProp, (r) => r.penaltyApplied)),
          formatMoney(sumOf(byProp, (r) => r.unappliedAmount)),
        ],
      }] : [],
    });
    if (!printed) toast.error('Pop-up blocked — allow pop-ups for this site to print');
  }, [canExportReports, currentCompany, report, filters, allUtilityTypes, summary, termTenant, termTenants, termUnit, termProperty]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="no-print flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-2">
        <div className="mx-auto flex h-full w-full max-w-none min-h-0 flex-1 flex-col gap-2">
          <ListToolbar>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
              {Number(summary.totalPayments || report.rows?.length || 0)} receipt{Number(summary.totalPayments || report.rows?.length || 0) !== 1 ? "s" : ""}
            </span>
            <ListToolbar.Divider />
            <AppSelect value={selMonth} onChange={(v) => applyMonthYear(v, selYear)} options={MONTHS} placeholder="Month" clearable compact />
            <AppSelect value={selYear} onChange={(v) => applyMonthYear(selMonth, v ?? selYear)} options={yearSelectOptions} compact />
            <ListToolbar.Input type="date" width="w-32" value={filters.startDate} onChange={setFilter("startDate")} />
            <ListToolbar.Input type="date" width="w-32" value={filters.endDate} onChange={setFilter("endDate")} />
            <AppSelect value={filters.zone || null} onChange={(v) => setFilters((p) => ({ ...p, zone: v ?? "", propertyId: "" }))} options={zoneOptions} placeholder="Zone" searchable clearable compact />
            <AppSelect value={filters.propertyId || null} onChange={(v) => setFilters((p) => ({ ...p, propertyId: v ?? "", zone: "" }))} options={propertyOptions} placeholder={termProperty} searchable clearable compact />
            <AppSelect value={filters.tenantId || null} onChange={(v) => setFilters((p) => ({ ...p, tenantId: v ?? "", unitId: "" }))} options={tenantOptions} placeholder={termTenant} searchable clearable compact />
            {(!isLandlordMode || units.length > 0) && (
              <AppSelect value={filters.unitId || null} onChange={(v) => setFilters((p) => ({ ...p, unitId: v ?? "" }))} options={unitOptions} placeholder={termUnit} searchable clearable compact />
            )}
            {!isLandlordMode && (
              <AppSelect value={filters.landlordId || null} onChange={(v) => setFilters((p) => ({ ...p, landlordId: v ?? "" }))} options={landlordOptions} placeholder={termLandlord} searchable clearable compact />
            )}
            <AppSelect value={filters.paymentMethod || null} onChange={(v) => setFilters((p) => ({ ...p, paymentMethod: v ?? "" }))} options={PAYMENT_METHOD_OPTIONS} placeholder="Method" clearable compact />
            <ListToolbar.Input value={filters.cashbook} onChange={setFilter("cashbook")} placeholder="Cashbook…" width="w-28" />
            <ListToolbar.Divider />
            <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={resetFilters} disabled={loading}>Reset</ListToolbar.Button>
            <ListToolbar.Divider />
            <ListToolbar.Button icon={FaFileDownload} variant="outline" onClick={handleExportCSV} disabled={!canExportReports}>Export</ListToolbar.Button>
            <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint} disabled={!canExportReports}>Print</ListToolbar.Button>
            <ListToolbar.Button icon={FaSyncAlt} variant="outline" onClick={() => loadReport()}>Refresh</ListToolbar.Button>
          </ListToolbar>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white border border-slate-200 shadow-lg">
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="min-w-full text-[10px] border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#0B3B2E] text-white">
                      <tr>
                        {['Date', 'Receipt #', termTenant, termUnit, 'Method', 'Collected', 'Allocated', 'Rent',
                          ...(hasUtilityBreakdown ? allUtilityTypes : ['Utilities']),
                          'Penalty', 'Unapplied', 'Cashbook'
                        ].map((h, i, arr) => (
                          <th key={h} className={`whitespace-nowrap px-2 py-1.5 text-left font-bold text-[9px] tracking-wide ${i >= 5 && i <= arr.length - 2 ? 'text-right' : ''} ${i < arr.length - 1 ? 'border-r border-white/10' : ''}`}>{h}</th>
                        ))}
                      </tr>
                      {stale && <TableProgressBar colSpan={10 + (hasUtilityBreakdown ? allUtilityTypes.length : 1)} />}
                    </thead>
                    <tbody className={stale ? STALE_BODY_CLASS : undefined}>
                      {detailGroups.length === 0 ? (
                        <tr><td colSpan={10 + (hasUtilityBreakdown ? allUtilityTypes.length : 1)} className="px-3 py-6 text-center text-slate-400 text-[11px]">
                          {showSpinner ? <span className={spinnerVisible ? '' : 'invisible'}><MilikLoader size="md" /></span> : 'No receipts found for the selected filters.'}
                        </td></tr>
                      ) : detailGroups.map((group) => {
                        const gC = group.rows.reduce((s, r) => s + Number(r.amount || 0), 0);
                        const gA = group.rows.reduce((s, r) => s + Number(r.allocatedAmount || 0), 0);
                        const gR = group.rows.reduce((s, r) => s + Number(r.rentApplied || 0), 0);
                        const gP = group.rows.reduce((s, r) => s + Number(r.penaltyApplied || 0), 0);
                        const gU = group.rows.reduce((s, r) => s + Number(r.unappliedAmount || 0), 0);
                        const gUt = group.rows.reduce((s, r) => s + Number(r.utilityApplied || 0), 0);
                        const gUtMap = hasUtilityBreakdown
                          ? allUtilityTypes.reduce((m, ut) => { m[ut] = group.rows.reduce((s, r) => s + Number(r.utilityBreakdown?.[ut] || 0), 0); return m; }, {})
                          : {};
                        return (
                          <React.Fragment key={group.propertyId}>
                            {/* Property header row */}
                            <tr className="bg-[#0B3B2E]/8 border-y border-[#0B3B2E]/20">
                              <td colSpan={5} className="px-2 py-1.5 border-r border-[#0B3B2E]/20">
                                <div className="flex items-center gap-2">
                                  <span className="font-black text-[10px] text-[#0B3B2E] uppercase tracking-wide">{group.propertyName}</span>
                                  <span className="text-[8px] text-slate-500 font-semibold">{group.rows.length} receipt{group.rows.length !== 1 ? 's' : ''}</span>
                                </div>
                              </td>
                              <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-emerald-700">{formatMoney(gC)}</td>
                              <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-slate-600">{formatMoney(gA)}</td>
                              <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-slate-600">{formatMoney(gR)}</td>
                              {hasUtilityBreakdown
                                ? allUtilityTypes.map((ut) => <td key={ut} className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-slate-600">{gUtMap[ut] > 0 ? formatMoney(gUtMap[ut]) : <span className="text-slate-300">—</span>}</td>)
                                : <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-slate-600">{gUt > 0 ? formatMoney(gUt) : <span className="text-slate-300">—</span>}</td>
                              }
                              <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-slate-600">{gP > 0 ? formatMoney(gP) : <span className="text-slate-300">—</span>}</td>
                              <td className="px-2 py-1.5 border-r border-[#0B3B2E]/20 text-right text-[9px] font-bold text-amber-700">{gU > 0 ? formatMoney(gU) : <span className="text-slate-300">—</span>}</td>
                              <td className="px-2 py-1.5"></td>
                            </tr>
                            {/* Detail rows */}
                            {group.rows.map((row, idx) => (
                              <tr key={row.receiptId || `${group.propertyId}-${idx}`} className={`border-b border-gray-100 ${idx % 2 === 0 ? 'bg-white hover:bg-emerald-50/30' : 'bg-slate-50/50 hover:bg-emerald-50/30'}`}>
                                <td className="px-2 py-1 border-r border-gray-100 text-slate-700 whitespace-nowrap">{fmtDate(row.paymentDate)}</td>
                                <td className="px-2 py-1 border-r border-gray-100 font-semibold text-slate-900">{row.receiptNumber || '—'}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-slate-700">{row.tenantName}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-slate-700">{row.unitNumber}</td>
                                <td className="px-2 py-1 border-r border-gray-100 capitalize text-slate-700">{formatMethod(row.paymentMethod)}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-right font-semibold text-emerald-700">{formatMoney(row.amount)}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-right text-slate-700">{formatMoney(row.allocatedAmount)}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-right text-slate-700">{formatMoney(row.rentApplied)}</td>
                                {hasUtilityBreakdown
                                  ? allUtilityTypes.map((ut) => <td key={ut} className="px-2 py-1 border-r border-gray-100 text-right text-slate-700">{formatMoney(row.utilityBreakdown?.[ut] || 0)}</td>)
                                  : <td className="px-2 py-1 border-r border-gray-100 text-right text-slate-700">{formatMoney(row.utilityApplied)}</td>
                                }
                                <td className="px-2 py-1 border-r border-gray-100 text-right text-slate-700">{formatMoney(row.penaltyApplied)}</td>
                                <td className="px-2 py-1 border-r border-gray-100 text-right font-semibold text-amber-700">{formatMoney(row.unappliedAmount)}</td>
                                <td className="px-2 py-1 text-slate-700">{row.cashbook || '—'}</td>
                              </tr>
                            ))}
                          </React.Fragment>
                        );
                      })}
                      {/* Grand total */}
                      {(report.rows || []).length > 0 && (() => {
                        const allRows = report.rows || [];
                        const utMap = hasUtilityBreakdown
                          ? allUtilityTypes.reduce((m, ut) => { m[ut] = allRows.reduce((s, r) => s + Number(r.utilityBreakdown?.[ut] || 0), 0); return m; }, {})
                          : {};
                        return (
                          <tr className="sticky bottom-0 bg-[#0B3B2E] text-white">
                            <td colSpan={5} className="px-2 py-1.5 font-black text-[9px] uppercase tracking-wide">
                              Grand Total · {allRows.length} receipts · {detailGroups.length} {detailGroups.length === 1 ? 'property' : 'properties'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-black text-[9px] text-emerald-300">{formatMoney(allRows.reduce((s, r) => s + Number(r.amount || 0), 0))}</td>
                            <td className="px-2 py-1.5 text-right font-black text-[9px]">{formatMoney(allRows.reduce((s, r) => s + Number(r.allocatedAmount || 0), 0))}</td>
                            <td className="px-2 py-1.5 text-right font-black text-[9px]">{formatMoney(allRows.reduce((s, r) => s + Number(r.rentApplied || 0), 0))}</td>
                            {hasUtilityBreakdown
                              ? allUtilityTypes.map((ut) => <td key={ut} className="px-2 py-1.5 text-right font-black text-[9px]">{formatMoney(utMap[ut] || 0)}</td>)
                              : <td className="px-2 py-1.5 text-right font-black text-[9px]">{formatMoney(allRows.reduce((s, r) => s + Number(r.utilityApplied || 0), 0))}</td>
                            }
                            <td className="px-2 py-1.5 text-right font-black text-[9px]">{formatMoney(allRows.reduce((s, r) => s + Number(r.penaltyApplied || 0), 0))}</td>
                            <td className="px-2 py-1.5 text-right font-black text-[9px] text-amber-300">{formatMoney(allRows.reduce((s, r) => s + Number(r.unappliedAmount || 0), 0))}</td>
                            <td className="px-2 py-1.5"></td>
                          </tr>
                        );
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
    </DashboardLayout>
  );
};

export default RentalCollectionReport;
