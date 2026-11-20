// A dedicated, filterable, printable list of every buyer invoice — pulled out of the Deal detail
// sidebar (which used to embed the full list) so that panel stays lean and this becomes a normal,
// browsable list page like every other Property Sale record type. Backed entirely by the existing
// GET /sale/invoices (listInvoices) — see invoicesController.js; no new backend surface beyond the
// deal/date filters and agent-scoping added alongside this page.
import React, { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FaPrint } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterDateRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";
import { printSaleDocument } from "./salePrint";
import { printInvoiceById } from "./SaleInvoicePrint";

const DEFAULT_PAGE_SIZE = 50;

const invoiceCols = (T) => [
  { label: "Invoice No." },
  { label: T.saleDeal },
  { label: "Property" },
  { label: T.saleBuyer },
  { label: "Issue Date" },
  { label: "Amount", align: "right" },
];

const renderInvoiceRow = (inv) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono font-black text-[#0B3B2E]">{inv.invoiceNumber}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-600">{inv.deal?.dealNumber || "—"}</td>
    <td className="max-w-[160px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-700">{inv.deal?.listing?.title || inv.deal?.listing?.listingNumber || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{inv.deal?.buyer?.fullName || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono tabular-nums text-slate-500">{fmtDate(inv.issueDate || inv.createdAt)}</td>
    <td className="px-3 py-1.5 text-right font-mono font-black tabular-nums text-slate-900">{fmtKES(inv.totalAmount)}</td>
  </>
);

const SaleInvoices = () => {
  const T = useTerms("saleDeal", "saleDeals", "saleBuyer");
  const invoiceColumns = useMemo(() => invoiceCols(T), [T]);
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz = currentCompany?._id;
  const [searchParams] = useSearchParams();

  const [dealFilt,  setDealFilt]  = useTabState("/sale/invoices:deal", searchParams.get("deal") || "");
  const [dateFrom,  setDateFrom]  = useTabState("/sale/invoices:dateFrom", "");
  const [dateTo,    setDateTo]    = useTabState("/sale/invoices:dateTo", "");
  const [page,      setPage]      = useTabState("/sale/invoices:page", 1);
  const [pageSize,  setPageSize]  = useTabState("/sale/invoices:pageSize", DEFAULT_PAGE_SIZE);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [printingAll, setPrintingAll] = useState(false);

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-invoices", biz, dealFilt, dateFrom, dateTo, page, pageSize],
    queryFn: () => saleApi.listInvoices({
      ...(dealFilt  && { deal: dealFilt }),
      ...(dateFrom  && { dateFrom }),
      ...(dateTo    && { dateTo }),
      page, limit: pageSize,
    }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });
  const invoices   = useMemo(() => data?.data ?? [], [data?.data]);
  const total      = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const { data: dealsData } = useQuery({
    queryKey: ["sale-deals-ref", biz],
    queryFn:  () => saleApi.listDeals({ business: biz, limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });
  const dealOptions = useMemo(() => (dealsData?.data ?? []).map((d) => ({
    value: d._id, label: `${d.dealNumber} — ${d.listing?.title || d.listing?.listingNumber || ""}`,
  })), [dealsData]);

  const isChecked   = useCallback((row) => selectedIds.has(row._id), [selectedIds]);
  const onCheckRow  = useCallback((row) => setSelectedIds((prev) => {
    const next = new Set(prev);
    next.has(row._id) ? next.delete(row._id) : next.add(row._id);
    return next;
  }), []);
  const allChecked  = invoices.length > 0 && invoices.every((i) => selectedIds.has(i._id));
  const someChecked = selectedIds.size > 0 && !allChecked;
  const onCheckAll  = useCallback(() => setSelectedIds((prev) =>
    (invoices.length > 0 && invoices.every((i) => prev.has(i._id))) ? new Set() : new Set(invoices.map((i) => i._id))
  ), [invoices]);

  const renderInvoiceActions = useCallback((inv) => (
    <button
      type="button"
      onClick={() => printSaleDocument((win) => printInvoiceById(inv._id, { company: currentCompany, T, win }))}
      title="Print"
      className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]"
    >
      <FaPrint className="text-[9px]" />
    </button>
  ), [currentCompany, T]);

  const handlePrintSelected = async () => {
    if (selectedIds.size === 0) return;
    setPrintingAll(true);
    try {
      for (const id of selectedIds) {
        // Sequential on purpose — each opens its own print window.
        await printSaleDocument((win) => printInvoiceById(id, { company: currentCompany, T, win }));
      }
      toast.success(`Printed ${selectedIds.size} invoice${selectedIds.size !== 1 ? "s" : ""}`);
    } catch {
      toast.error("Some invoices failed to print");
    } finally {
      setPrintingAll(false);
    }
  };

  const resetFilters = () => { setDealFilt(""); setDateFrom(""); setDateTo(""); setPage(1); };
  const activeFilterCount = [dealFilt, dateFrom, dateTo].filter(Boolean).length;

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
        <SaleFilterBar
          onReset={resetFilters}
          activeCount={activeFilterCount}
          trailing={
            selectedIds.size > 0 && (
              <ListToolbar.Button icon={FaPrint} variant="outline" disabled={printingAll} onClick={handlePrintSelected}>
                {printingAll ? "Printing…" : `Print (${selectedIds.size})`}
              </ListToolbar.Button>
            )
          }
        >
          <AppSelect
            value={dealFilt}
            onChange={(v) => { setDealFilt(v ?? ""); setPage(1); }}
            options={dealOptions}
            placeholder={`All ${T.saleDeals}`}
            clearable
            compact
            searchable
          />
          <FilterDateRange
            from={dateFrom} to={dateTo}
            onFromChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            onToChange={(e) => { setDateTo(e.target.value); setPage(1); }}
          />
        </SaleFilterBar>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
          <MilikTable
            columns={invoiceColumns}
            rows={invoices}
            loading={isLoading}
            refreshing={isPlaceholderData}
            empty="No invoices found for the selected filter."
            onRowClick={onCheckRow}
            checkboxes
            allChecked={allChecked}
            someChecked={someChecked}
            onCheckAll={onCheckAll}
            isChecked={isChecked}
            onCheckRow={onCheckRow}
            renderRow={renderInvoiceRow}
            renderActions={renderInvoiceActions}
          />
          <PaginationBar
            page={page}
            pages={totalPages}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            loading={isFetching}
            label="invoices"
          />
        </div>
      </div>
    </PropertySaleShell>
  );
};

export default SaleInvoices;
