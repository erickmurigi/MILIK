import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaBan, FaChevronDown, FaPrint, FaRedoAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { todayISO } from "../../utils/dates";
import { printReceipt } from "../../utils/posReceipt";
import { inventoryApi, inventoryPages, toPage, normalizeList } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Field, Pill, textareaClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, personName, payLabel, fmtDateShort, fmtTime } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const NS = "/pos/sales";
const STATUS_OPTIONS = [{ value: "completed", label: "Completed" }, { value: "voided", label: "Voided" }];
const METHOD_OPTIONS = ["cash", "mpesa", "card", "credit"].map((m) => ({ value: m, label: `Paid by ${payLabel(m)}` }));
const defaultFilters = () => ({ search: "", location: "", status: "", method: "", from: todayISO(), to: todayISO() });

const COLUMNS = [
  { label: "Date", width: "11%" },
  { label: "Receipt", width: "11%" },
  { label: "Customer" },
  { label: "Location", width: "12%" },
  { label: "Paid by", width: "13%" },
  { label: "Cashier", width: "12%" },
  { label: "Status", width: "8%" },
  { label: "Total", align: "right", width: "10%" },
];

const SaleDetails = ({ sale }) => (
  <div className="grid gap-3 text-[11px] normal-case text-slate-700 lg:grid-cols-[1fr_260px]">
    <table className="w-full border border-slate-200 bg-white">
      <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
        <tr>
          <th className="px-2 py-1 text-left">Item</th>
          <th className="px-2 py-1 text-right">Qty</th>
          <th className="px-2 py-1 text-right">Price</th>
          <th className="px-2 py-1 text-right">Discount</th>
          <th className="px-2 py-1 text-right">VAT</th>
          <th className="px-2 py-1 text-right">Total</th>
        </tr>
      </thead>
      <tbody>
        {(sale.lines || []).map((l, i) => (
          <tr key={l._id || i} className="border-t border-slate-100">
            <td className="px-2 py-1 font-semibold text-slate-900">
              {l.productName}{l.sku && <span className="ml-1.5 font-normal text-slate-500">· {l.sku}</span>}
              {l.priceOverridden && <span className="ml-1.5"><Pill tone="amber" title="Price or discount changed with a manager's rights">Override</Pill></span>}
            </td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qty)}</td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtAmt(l.unitPrice)}</td>
            <td className="px-2 py-1 text-right tabular-nums">{l.discount ? fmtAmt(l.discount * l.qty) : ""}</td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtAmt(l.vatAmount)}<span className="ml-1 text-slate-500">{l.vatRate}%</span></td>
            <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtAmt(l.lineTotal)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <div className="space-y-1 border border-slate-200 bg-white p-2">
      {[
        ["Subtotal", sale.subtotal], ["Discount", sale.totalDiscount], [sale.pricesIncludeVat ? "VAT (included)" : "VAT", sale.totalVat],
      ].map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><span className="tabular-nums">{fmtAmt(v)}</span></div>)}
      <div className="flex justify-between border-t border-slate-200 pt-1 font-black text-slate-900"><span>Total</span><span className="tabular-nums">{fmtAmt(sale.grandTotal)}</span></div>
      {(sale.payments || []).map((p, i) => (
        <div key={i} className="flex justify-between text-slate-600">
          <span>{payLabel(p.method)}{p.ref && <span className="ml-1 text-slate-500">· {p.ref}</span>}</span>
          <span className="tabular-nums">{fmtAmt(p.amount)}</span>
        </div>
      ))}
      {sale.change > 0 && <div className="flex justify-between text-slate-600"><span>Change given</span><span className="tabular-nums">{fmtAmt(sale.change)}</span></div>}
      {sale.status === "voided" && (
        <p className="border-t border-slate-200 pt-1 text-red-700">
          Voided {fmtDateShort(sale.voidedAt)} by {personName(sale.voidedBy)}{sale.voidReason ? `: ${sale.voidReason}` : ""}
        </p>
      )}
      {sale.notes && <p className="border-t border-slate-200 pt-1 text-slate-600">{sale.notes}</p>}
    </div>
  </div>
);

const VoidModal = ({ sales, onClose, onDone }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const single = sales.length === 1 ? sales[0] : null;
  const submit = async () => {
    if (!reason.trim()) { toast.error("Enter the reason"); return; }
    setBusy(true);
    const results = await Promise.allSettled(sales.map((s) => inventoryApi.voidSale(s._id, { voidReason: reason.trim() })));
    const failed = results.filter((r) => r.status === "rejected");
    const done = sales.length - failed.length;
    if (done) toast.success(single ? `Sale ${single.receiptNumber} voided` : `${done} sale(s) voided`);
    if (failed.length) toast.error(single ? apiError(failed[0].reason, "Could not void the sale") : `${failed.length} sale(s) could not be voided`);
    onDone();
  };
  return (
    <Modal
      title={single ? `Void sale ${single.receiptNumber}` : `Void ${sales.length} sales`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={submit} disabled={busy || !reason.trim()} className={footerDanger}>{busy ? "Voiding…" : "Void"}</button>
        </>
      }
    >
      <p className="mb-2 text-xs text-slate-700">
        The items go back into stock and the takings are reversed in the books
        {single ? ` (KES ${fmtAmt(single.grandTotal)})` : ""}. This cannot be undone.
      </p>
      <Field label="Reason" required>
        <textarea autoFocus rows={3} className={textareaClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer returned the items" />
      </Field>
    </Modal>
  );
};

const POSSalesHistory = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [selected, setSelected] = useState(() => new Set());
  const [voiding, setVoiding] = useState(null); // array of sales
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkRef = useRef(null);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.location, filters.status, filters.method, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    location: filters.location || undefined,
    status: filters.status || undefined,
    method: filters.method || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.location, filters.status, filters.method, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.sales(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load sales"), []);
  const { rows, total, pages, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  // takings for the same location + dates (completed sales only)
  const { data: summary, refetch: refetchSummary } = useQuery({
    queryKey: ["inv-pos-sales-summary", business, filters.location, filters.from, filters.to],
    queryFn: () => inventoryApi.getSalesSummary({ location: filters.location || undefined, from: filters.from || undefined, to: filters.to || undefined }),
    enabled: !!business,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const { data: locations = [] } = useQuery({
    queryKey: ["inv-locations-ref", business],
    queryFn: async () => normalizeList(await inventoryApi.listLocations({ active: true }), "data"),
    enabled: !!business,
    staleTime: 5 * 60_000,
  });
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);

  const refresh = useCallback(() => { refetchSummary(); return reload(); }, [refetchSummary, reload]);

  // ── selection (only completed sales can be voided) ──
  const voidable = (s) => s.status === "completed";
  const selectable = rows.filter(voidable);
  const allChecked = selectable.length > 0 && selectable.every((r) => selected.has(r._id));
  const someChecked = selectable.some((r) => selected.has(r._id));
  const toggleRow = useCallback((row) => {
    if (!voidable(row)) return;
    setSelected((prev) => { const n = new Set(prev); if (n.has(row._id)) n.delete(row._id); else n.add(row._id); return n; });
  }, []);
  const toggleAll = useCallback(() => setSelected((prev) => {
    const n = new Set(prev);
    const ids = rows.filter(voidable).map((r) => r._id);
    if (ids.every((id) => n.has(id))) ids.forEach((id) => n.delete(id)); else ids.forEach((id) => n.add(id));
    return n;
  }), [rows]);

  const reprint = useCallback((s) => printReceipt(s, company, { locationName: s.location?.name }), [company]);

  const renderRow = useCallback((s) => {
    const methods = [...new Set((s.payments || []).map((p) => payLabel(p.method)))].join(" + ");
    const customer = [s.customerName, s.customerPhone].filter(Boolean).join(" · ");
    return (
      <>
        <td className={`${cell} truncate text-slate-600`}>{fmtDateShort(s.createdAt)}<span className="ml-1.5 text-slate-500">{fmtTime(s.createdAt)}</span></td>
        <td className={`${cell} truncate font-bold text-slate-900`}>{s.receiptNumber}</td>
        <td className={`${cell} truncate normal-case`} title={[customer, s.notes].filter(Boolean).join(" · ")}>
          {customer ? <span className="font-semibold text-slate-900">{customer}</span> : <span className="text-slate-500">Walk-in</span>}
          <span className="ml-1.5 text-slate-500">· {s.lines?.length || 0} item{s.lines?.length === 1 ? "" : "s"}</span>
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{s.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{methods || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{personName(s.cashier)}</td>
        <td className={cell}><Pill tone={s.status === "voided" ? "red" : "green"}>{s.status === "voided" ? "Voided" : "Completed"}</Pill></td>
        <td className={`${cellLast} text-right font-bold tabular-nums ${s.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(s.grandTotal)}</td>
      </>
    );
  }, []);

  const renderActions = useCallback((s) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Print receipt" onClick={() => reprint(s)} className={actionBtn}><FaPrint size={12} /></button>
      {voidable(s) && <button type="button" title="Void sale" onClick={() => setVoiding([s])} className={actionBtnDanger}><FaBan size={11} /></button>}
    </div>
  ), [reprint]);

  const renderExpanded = useCallback((s) => <SaleDetails sale={s} />, []);

  const byMethod = summary?.byPaymentMethod || {};
  const selCount = selected.size;
  const hasFilters = !!(filters.search || filters.location || filters.status || filters.method);
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(inventoryPages.sales, params);
    setPrinting(false);
    if (!pg) return;
    const done = (s) => s.status === "completed";
    const dates = filters.from === filters.to ? fmtDateShort(filters.from) : `${filters.from ? fmtDateShort(filters.from) : "Start"} to ${filters.to ? fmtDateShort(filters.to) : "today"}`;
    printInvList({
      title: "Sales Report",
      subtitle: dates,
      kicker: "Point of Sale",
      company,
      filters: [["Location", locationOptions.find((o) => o.value === filters.location)?.label || "All locations"], ["Payment", filters.method ? payLabel(filters.method) : ""], ["Status", filters.status], ["Search", search]],
      summaryItems: [["Sales", String(summary?.count ?? 0)], ["Takings", `KES ${fmtAmt(summary?.grandTotal)}`], ["VAT", `KES ${fmtAmt(summary?.totalVat)}`], ...Object.entries(byMethod).filter(([, v]) => v).map(([m, v]) => [payLabel(m), fmtAmt(v)])],
      columns: [
        { label: "Date", value: (s) => `${fmtDateShort(s.createdAt)} ${fmtTime(s.createdAt)}` },
        { label: "Receipt", bold: true, value: (s) => s.receiptNumber },
        { label: "Customer", value: (s) => [s.customerName || "Walk-in", s.customerPhone].filter(Boolean).join(" · ") },
        { label: "Items", align: "right", value: (s) => String(s.lines?.length || 0) },
        { label: "Paid by", value: (s) => [...new Set((s.payments || []).map((p) => payLabel(p.method)))].join(" + ") },
        { label: "Cashier", value: (s) => personName(s.cashier) },
        { label: "Status", value: (s) => (done(s) ? "Completed" : "Voided"), tone: (s) => (done(s) ? "" : "neg") },
        { label: "Total (KES)", align: "right", bold: true, value: (s) => fmtAmt(s.grandTotal), sum: (s) => (done(s) ? Number(s.grandTotal || 0) : 0), format: fmtAmt },
      ],
      rows: pg.data,
      noun: ["sale", "sales"],
      notes: ["Totals count completed sales only; voided sales are listed for the record."],
    });
  };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Sales" value={summary?.count ?? 0} title="Completed sales for these dates and location" />
        <ListToolbar.Stat label="Takings" value={`KES ${fmtAmt(summary?.grandTotal)}`} />
        <ListToolbar.Stat label="VAT" value={`KES ${fmtAmt(summary?.totalVat)}`} />
        {Object.entries(byMethod).filter(([, v]) => v).map(([m, v]) => (
          <ListToolbar.Stat key={m} label={payLabel(m)} value={fmtAmt(v)} />
        ))}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Receipt, customer, phone…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        <AppSelect value={filters.method} onChange={(v) => setF("method", v ?? "")} options={METHOD_OPTIONS} placeholder="Any payment" clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {(hasFilters || filters.from !== todayISO() || filters.to !== todayISO()) && (
          <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>
        )}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
        <ListToolbar.Button ref={bulkRef} onClick={() => setBulkOpen((o) => !o)} icon={FaChevronDown} variant="outline" disabled={!selCount}>Actions</ListToolbar.Button>
        <ListToolbar.Menu open={bulkOpen} onClose={() => setBulkOpen(false)} anchorRef={bulkRef}>
          <ListToolbar.MenuItem icon={FaBan} className="text-red-700" onClick={() => { setBulkOpen(false); setVoiding(rows.filter((r) => selected.has(r._id))); }}>Void selected</ListToolbar.MenuItem>
        </ListToolbar.Menu>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="1040px"
          actionsWidth="80px"
          empty={hasFilters ? "No sales match these filters." : "No sales for these dates."}
          renderRow={renderRow}
          renderActions={renderActions}
          renderExpanded={renderExpanded}
          checkboxes
          allChecked={allChecked}
          someChecked={someChecked && !allChecked}
          onCheckAll={toggleAll}
          isChecked={(r) => selected.has(r._id)}
          onCheckRow={toggleRow}
          isCheckDisabled={(r) => !voidable(r)}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="sales"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
          leftExtra={selCount ? <ListToolbar.Stat label="Selected" value={selCount} /> : null}
        />
      </div>

      {voiding && (
        <VoidModal
          sales={voiding}
          onClose={() => setVoiding(null)}
          onDone={() => { setVoiding(null); setSelected(new Set()); refresh(); }}
        />
      )}
    </InventoryShell>
  );
};

export default POSSalesHistory;
