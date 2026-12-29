import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTabState } from '../../hooks/useTabState';
import { useLocation } from "react-router-dom";
import { useDispatch, useSelector } from 'react-redux';
import { selectCurrentCompany, selectCurrentUser, selectAllProperties } from '../../redux/selectors';
import { FaFileDownload, FaFilter, FaPrint, FaReceipt } from 'react-icons/fa';
import { toast } from "react-toastify";
import { hasCompanyPermission } from '../../utils/permissions';
import AppSelect from '../../components/common/AppSelect';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import ListToolbar from '../../components/common/ListToolbar';
import MilikTable from '../../components/common/MilikTable';
import { getProperties } from '../../redux/propertyRedux';
import { fetchCompanySettings, selectCompanySettings } from '../../redux/companySettingsRedux';
import { adminRequests } from '../../utils/requestMethods';
import { formatMoney } from '../../utils/money';
import PaginationBar from '../../components/PaginationBar';
import { useTerms } from '../../hooks/useTerm';
import printTabularList from '../../utils/printList';
import { isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { fmtDate } from "../../utils/dates";

const DEFAULT_RATE = 16;

const parseDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

// Builds the YYYY-MM-DD string from local date components, not toISOString() (which converts to
// UTC first — local midnight shifts back to the previous day in any timezone ahead of UTC).
const toDateInput = (value) => {
  const date = parseDate(value) || new Date();
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const withinRange = (value, startDate, endDate) => {
  const date = parseDate(value);
  if (!date) return false;
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (start && date < start) return false;
  if (end) {
    const cappedEnd = new Date(end);
    cappedEnd.setHours(23, 59, 59, 999);
    if (date > cappedEnd) return false;
  }
  return true;
};

const TaxReports = () => {
  const dispatch = useDispatch();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const canExportReports = hasCompanyPermission(currentUser || {}, currentCompany, "financialReports", "export", "accounts");
  const properties = useSelector(selectAllProperties);

  // Rendered under more than one route; keying tab state by the actual route keeps each tab separate
  // and lets closing a tab clear its own state.
  const { pathname: tabRoute } = useLocation();
  const [filters, setFilters] = useTabState(`${tabRoute}:filters`, () => ({
    startDate: toDateInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    endDate: toDateInput(new Date()),
    propertyId: '',
  }));
  const setFilter = (key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const storedSettings = useSelector(selectCompanySettings);
  const companyTaxConfig = storedSettings || { taxSettings: { defaultVatRate: DEFAULT_RATE } };
  const [loading, setLoading] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [processedStatements, setProcessedStatements] = useState([]);
  const [currentPage, setCurrentPage] = useTabState(`${tabRoute}:currentPage`, 1);
  const [pageSize, setPageSize] = useTabState(`${tabRoute}:pageSize`, 50);

  const { property: termProperty } = useTerms("property");

  useEffect(() => {
    if (!currentCompany?._id) return;
    dispatch(getProperties({ business: currentCompany._id }));
    dispatch(fetchCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);

  useEffect(() => {
    let cancelled = false;

    const loadTaxData = async () => {
      if (!currentCompany?._id) return;
      setLoading(true);
      try {
        const invoiceUrl = `/tenant-invoices?business=${currentCompany._id}${filters.startDate ? `&fromDate=${filters.startDate}` : ""}${filters.endDate ? `&toDate=${filters.endDate}` : ""}`;
        const statementParams = new URLSearchParams();
        if (filters.startDate) statementParams.set("startDate", filters.startDate);
        if (filters.endDate) statementParams.set("endDate", filters.endDate);
        const statementQuery = statementParams.toString() ? `?${statementParams}` : "";
        const [invoiceRes, statementRes] = await Promise.all([
          adminRequests.get(invoiceUrl),
          adminRequests.get(`/processed-statements/business/${currentCompany._id}${statementQuery}`),
        ]);

        if (cancelled) return;

        setInvoices(Array.isArray(invoiceRes?.data) ? invoiceRes.data : []);

        const statements = Array.isArray(statementRes?.data?.statements)
          ? statementRes.data.statements
          : Array.isArray(statementRes?.data)
          ? statementRes.data
          : [];
        setProcessedStatements(statements);
      } catch {
        if (!cancelled) {
          toast.error('Failed to load tax report data');
          setInvoices([]);
          setProcessedStatements([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadTaxData();
    return () => {
      cancelled = true;
    };
  }, [currentCompany?._id, filters.startDate, filters.endDate]);

  // Stable option array — avoids busting AppSelect's internal useMemo on every render
  const propertyOptions = useMemo(() => properties.map((p) => ({ value: p._id, label: p.propertyName })), [properties]);

  const rows = useMemo(() => {
    const invoiceRows = invoices
      .filter((invoice) => {
        if (filters.propertyId && String(invoice?.property?._id || invoice?.property) !== String(filters.propertyId)) return false;
        if (['cancelled', 'reversed'].includes(String(invoice?.status || '').toLowerCase())) return false;
        // taxSnapshot is computed and saved on the invoice BEFORE GL posting is even attempted,
        // so an invoice whose posting genuinely failed (e.g. a misconfigured VAT account) still
        // carries a non-zero taxSnapshot.taxAmount despite having no ledger entry at all — this
        // report must only reflect tax actually in the books. "not_applicable" (off-ledger mode,
        // posting deliberately skipped by design) is not a failure and stays included.
        if (['failed', 'unposted'].includes(String(invoice?.postingStatus || '').toLowerCase())) return false;
        return Number(invoice?.taxSnapshot?.taxAmount || 0) > 0;
      })
      .map((invoice) => ({
        id: `invoice-${invoice._id}`,
        // VAT on rent and utilities is the landlord's to pay, unless the company owns the property itself
        isLandlordVat: !isSelfManagingLandlordCompany(currentCompany) && ['RENT_CHARGE', 'UTILITY_CHARGE'].includes(invoice?.category),
        source: 'Tenant Invoice',
        date: invoice?.invoiceDate || invoice?.createdAt,
        reference: invoice?.invoiceNumber || invoice?._id,
        propertyName: invoice?.property?.propertyName || invoice?.propertyName || '-',
        partyName:
          invoice?.tenant?.name ||
          invoice?.tenant?.tenantName ||
          [invoice?.tenant?.firstName, invoice?.tenant?.lastName].filter(Boolean).join(' ') ||
          '-',
        taxCode: invoice?.taxSnapshot?.taxCodeKey || 'vat_standard',
        taxRate: Number(invoice?.taxSnapshot?.taxRate || 0),
        netAmount: Number(invoice?.taxSnapshot?.netAmount || invoice?.amount || 0),
        taxAmount: Number(invoice?.taxSnapshot?.taxAmount || 0),
        grossAmount: Number(invoice?.taxSnapshot?.grossAmount || invoice?.amount || 0),
      }));

    const statementRows = processedStatements
      .filter((statement) => {
        if (filters.propertyId && String(statement?.property?._id || statement?.property) !== String(filters.propertyId)) return false;
        if (!withinRange(statement?.closedAt || statement?.cutoffAt || statement?.createdAt, filters.startDate, filters.endDate)) return false;
        if (String(statement?.status || '').toLowerCase() === 'reversed') return false;
        return Number(statement?.commissionTaxAmount || 0) > 0;
      })
      .map((statement) => ({
        id: `statement-${statement._id}`,
        source: 'Processed Statement Commission',
        date: statement?.closedAt || statement?.cutoffAt || statement?.createdAt,
        reference: statement?.sourceStatementNumber || statement?._id,
        propertyName: statement?.property?.propertyName || statement?.propertyName || '-',
        partyName:
          statement?.landlord?.landlordName ||
          [statement?.landlord?.firstName, statement?.landlord?.lastName].filter(Boolean).join(' ') ||
          '-',
        taxCode: statement?.commissionTaxCodeKey || 'vat_standard',
        taxRate: Number(statement?.commissionTaxRate || 0),
        netAmount: Number(statement?.commissionAmount || 0),
        taxAmount: Number(statement?.commissionTaxAmount || 0),
        grossAmount: Number(statement?.commissionGrossAmount || (Number(statement?.commissionAmount || 0) + Number(statement?.commissionTaxAmount || 0))),
      }));

    return [...invoiceRows.map((r) => (r.isLandlordVat ? { ...r, source: "Tenant Invoice (landlord's VAT)" } : r)), ...statementRows].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [filters.endDate, filters.propertyId, filters.startDate, invoices, processedStatements, currentCompany]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => ({
          netAmount: acc.netAmount + Number(row.netAmount || 0),
          taxAmount: acc.taxAmount + Number(row.taxAmount || 0),
          landlordTax: acc.landlordTax + (row.isLandlordVat ? Number(row.taxAmount || 0) : 0),
          grossAmount: acc.grossAmount + Number(row.grossAmount || 0),
        }),
        { netAmount: 0, taxAmount: 0, landlordTax: 0, grossAmount: 0 }
      ),
    [rows]
  );

  const totalPages = useMemo(() => Math.max(1, Math.ceil(rows.length / pageSize)), [rows.length, pageSize]);
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const paginatedRows = useMemo(() => rows.slice(startIndex, endIndex), [rows, startIndex, endIndex]);

  useChangeEffect(() => {
    setCurrentPage(1);
  }, [filters.startDate, filters.endDate, filters.propertyId]);

  useEffect(() => {
    if (rows.length > 0 && currentPage !== safeCurrentPage) setCurrentPage(safeCurrentPage); // not while (re)loading: an empty list would reset the remembered page
  }, [currentPage, safeCurrentPage, rows.length]);

  const handleExportCSV = () => {
    if (!canExportReports) {
      toast.error("You do not have permission to export reports");
      return;
    }
    const csv = [
      ['Date', 'Source', 'Reference', termProperty, 'Party', 'Tax Code', 'Tax Rate', 'Net Amount', 'Tax Amount', 'Gross Amount'].join(','),
      ...rows.map((row) => [
        new Date(row.date).toLocaleDateString(),
        row.source,
        row.reference,
        row.propertyName,
        row.partyName,
        row.taxCode,
        row.taxRate,
        row.netAmount,
        row.taxAmount,
        row.grossAmount,
      ].join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `milik_tax_report_${filters.startDate}_to_${filters.endDate}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const companyName = currentCompany?.name || currentCompany?.companyName || currentCompany?.businessName || "Milik";
  const preparedBy = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "Milik Admin";

  const handlePrint = useCallback(() => {
    if (!canExportReports) { toast.error("You do not have permission to print reports"); return; }
    const printed = printTabularList({
      title: 'Tax Report',
      subtitle: `Period: ${fmtDate(filters.startDate)} to ${fmtDate(filters.endDate)}`,
      company: currentCompany,
      columns: [
        { label: 'Date', value: (r) => (r.date ? new Date(r.date).toLocaleDateString() : '—') },
        { label: 'Source', value: (r) => r.source || '' },
        { label: 'Reference', value: (r) => r.reference || '' },
        { label: termProperty, value: (r) => r.propertyName || '' },
        { label: 'Party', value: (r) => r.partyName || '', bold: true },
        { label: 'Tax Code', value: (r) => r.taxCode || '' },
        { label: 'Rate', align: 'right', value: (r) => `${r.taxRate || 0}%` },
        { label: 'Net', align: 'right', value: (r) => formatMoney(r.netAmount) },
        { label: 'Tax', align: 'right', value: (r) => formatMoney(r.taxAmount) },
        { label: 'Gross', align: 'right', value: (r) => formatMoney(r.grossAmount), bold: true },
      ],
      rows,
      summaryItems: [
        ['Taxable Net Amount', formatMoney(totals.netAmount)],
        ["Company's VAT", formatMoney(totals.taxAmount - totals.landlordTax)],
        ["Landlords' VAT", formatMoney(totals.landlordTax)],
        ['Gross Value', formatMoney(totals.grossAmount)],
        ['Total Records', String(rows.length)],
      ],
      totalsRow: [`TOTALS (${rows.length} records)`, '', '', '', '', '', '', formatMoney(totals.netAmount), formatMoney(totals.taxAmount), formatMoney(totals.grossAmount)],
    });
    if (!printed) toast.error('Pop-up blocked — allow pop-ups for this site to print');
  }, [canExportReports, currentCompany, rows, totals, filters.startDate, filters.endDate, termProperty]);

  const renderTaxRow = useCallback((row) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100">{new Date(row.date).toLocaleDateString()}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">{row.source}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-900">{row.reference}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">{row.propertyName}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">{row.partyName}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">{row.taxCode}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right">{row.taxRate.toFixed(2)}%</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right">{formatMoney(row.netAmount)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold text-slate-900">{formatMoney(row.taxAmount)}</td>
      <td className="px-3 py-1.5 text-right font-bold text-slate-900">{formatMoney(row.grossAmount)}</td>
    </>
  ), []);

  return (
    <DashboardLayout lockContentScroll>
      <div className="print-only-wrapper">
        <style>{`
          @page { size: landscape; margin: 10mm; }
          .tax-print-shell { font-family: Arial, sans-serif; color: #0f172a; }
          .tax-print-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 10px; }
          .tax-print-brand { color: #0B3B2E; font-size: 9px; text-transform: uppercase; letter-spacing: 0.14em; font-weight: 900; }
          .tax-print-title { margin: 2px 0 4px; font-size: 18px; font-weight: 900; color: #0f172a; }
          .tax-print-meta { text-align: right; font-size: 9px; color: #475569; line-height: 1.6; }
          .tax-print-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; }
          .tax-print-metric { border: 1px solid #dbe2ea; border-radius: 6px; background: #f8fafc; padding: 6px 8px; }
          .tax-print-label { font-size: 8px; text-transform: uppercase; letter-spacing: 0.12em; color: #64748b; font-weight: 800; }
          .tax-print-value { margin-top: 3px; font-size: 13px; font-weight: 900; color: #0f172a; }
          .tax-print-table { width: 100%; border-collapse: collapse; font-size: 8.5px; }
          .tax-print-table th, .tax-print-table td { border: 1px solid #dbe2ea; padding: 4px 5px; vertical-align: top; }
          .tax-print-table thead th { background: #edf4f0; color: #0B3B2E; font-size: 7.5px; text-transform: uppercase; letter-spacing: 0.1em; font-weight: 800; }
          .tr { text-align: right; }
        `}</style>
        <div className="tax-print-shell">
          <div className="tax-print-header">
            <div>
              <div className="tax-print-brand">{companyName}</div>
              <h1 className="tax-print-title">Tax Report</h1>
              <p style={{ margin: 0, fontSize: "10px", color: "#475569" }}>VAT and tax summary for the selected period.</p>
            </div>
            <div className="tax-print-meta">
              <div><strong>Period:</strong> {filters.startDate} to {filters.endDate}</div>
              <div><strong>{termProperty}:</strong> {filters.propertyId ? (properties.find((p) => String(p._id) === filters.propertyId)?.propertyName || "Selected") : `All ${termProperty}s`}</div>
              <div><strong>Generated:</strong> {new Date().toLocaleString()}</div>
              <div><strong>Prepared by:</strong> {preparedBy}</div>
            </div>
          </div>
          <div className="tax-print-grid">
            {[
              { label: "Net Amount", value: formatMoney(totals.netAmount) },
              { label: "Company's VAT", value: formatMoney(totals.taxAmount - totals.landlordTax) },
              { label: "Landlords' VAT", value: formatMoney(totals.landlordTax) },
              { label: "Gross Amount", value: formatMoney(totals.grossAmount) },
            ].map((c) => (
              <div key={c.label} className="tax-print-metric">
                <div className="tax-print-label">{c.label}</div>
                <div className="tax-print-value">{c.value}</div>
              </div>
            ))}
          </div>
          <table className="tax-print-table">
            <thead>
              <tr>
                {["Date", "Source", "Reference", termProperty, "Party", "Tax Code", "Rate %", "Net", "Tax", "Gross"].map((h) => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={10} style={{ textAlign: "center", padding: "12px" }}>No taxable entries found for the selected period.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.date ? new Date(row.date).toLocaleDateString() : "—"}</td>
                  <td>{row.source}</td>
                  <td>{row.reference}</td>
                  <td>{row.propertyName}</td>
                  <td>{row.partyName}</td>
                  <td>{row.taxCode}</td>
                  <td className="tr">{row.taxRate}%</td>
                  <td className="tr">{formatMoney(row.netAmount)}</td>
                  <td className="tr">{formatMoney(row.taxAmount)}</td>
                  <td className="tr"><strong>{formatMoney(row.grossAmount)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 p-2 print:hidden">
        <div className="mx-auto flex w-full max-w-full min-h-0 flex-1 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
            <ListToolbar>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Net: {formatMoney(totals.netAmount)}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Company's VAT: {formatMoney(totals.taxAmount - totals.landlordTax)}</span>
              {totals.landlordTax > 0 && (
                <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Landlords' VAT: {formatMoney(totals.landlordTax)}</span>
              )}
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Gross: {formatMoney(totals.grossAmount)}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Default VAT Rate: {Number(companyTaxConfig?.taxSettings?.defaultVatRate || DEFAULT_RATE)}%</span>

              <ListToolbar.Divider />

              <span className="shrink-0 text-[10px] font-semibold text-slate-500">From</span>
              <ListToolbar.Input width="w-[5.5rem]" type="date" value={filters.startDate} onChange={setFilter("startDate")} />
              <span className="shrink-0 text-[10px] font-semibold text-slate-500">To</span>
              <ListToolbar.Input width="w-[5.5rem]" type="date" value={filters.endDate} onChange={setFilter("endDate")} />
              <AppSelect
                value={filters.propertyId}
                onChange={(v) => setFilters((prev) => ({ ...prev, propertyId: v ?? '' }))}
                options={propertyOptions}
                placeholder={`All ${termProperty}s`}
                searchable
                clearable
                compact
              />

              <ListToolbar.Divider />

              <div className="ml-auto flex shrink-0 items-center gap-1">
                <ListToolbar.Button icon={FaFileDownload} variant="accent" onClick={handleExportCSV} disabled={!canExportReports} title={canExportReports ? "Export CSV" : "You do not have permission to export reports"}>Export CSV</ListToolbar.Button>
                <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint} disabled={!canExportReports} title={canExportReports ? "Print" : "You do not have permission to print reports"}>Print</ListToolbar.Button>
              </div>
            </ListToolbar>

            <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
              <MilikTable
                minWidth="1000px"
                columns={[
                  { label: "Date" },
                  { label: "Source" },
                  { label: "Reference" },
                  { label: termProperty },
                  { label: "Party" },
                  { label: "Tax Code" },
                  { label: "Rate", align: "right" },
                  { label: "Net", align: "right" },
                  { label: "Tax", align: "right" },
                  { label: "Gross", align: "right" },
                ]}
                rows={paginatedRows}
                rowKey="id"
                loading={loading}
                empty="No tax rows found for the selected period."
                renderRow={renderTaxRow}
              />
            </div>
            <PaginationBar
              page={safeCurrentPage}
              pages={totalPages}
              total={rows.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
              loading={loading}
              label="tax rows"
            />
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
};

export default TaxReports;
