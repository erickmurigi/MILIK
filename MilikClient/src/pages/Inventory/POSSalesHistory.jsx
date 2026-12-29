import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaBan, FaChevronDown, FaCloudUploadAlt, FaPrint, FaRedoAlt, FaSms, FaUndoAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import SentTags from "../../components/common/SentTags";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { todayISO } from "../../utils/dates";
import { printReceipt } from "../../utils/posReceipt";
import { inventoryApi, inventoryPages, toPage, normalizeList, approvalNeeded } from "../../services/inventoryApi";
import useManagerApproval from "../../components/pos/useManagerApproval";
import {
  NS_PAGE_SIZE, Field, Pill, textareaClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, personName, payLabel, fmtDateShort, fmtTime } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";
import ReturnModal from "./ReturnModal";

const NS = "/pos/sales";
const STATUS_OPTIONS = [{ value: "completed", label: "Completed" }, { value: "voided", label: "Voided" }];
const METHOD_OPTIONS = ["cash", "mpesa", "card", "credit"].map((m) => ({ value: m, label: `Paid by ${payLabel(m)}` }));
const ETIMS_OPTIONS = [
  { value: "attention", label: "KRA: not sent yet" }, { value: "pending", label: "KRA: pending" },
  { value: "failed", label: "KRA: failed" }, { value: "sent", label: "KRA: sent" },
];
const defaultFilters = () => ({ search: "", location: "", status: "", method: "", etims: "", from: todayISO(), to: todayISO() });

// KRA eTIMS: the void's credit note while it is still open, otherwise the sale's own invoice.
const kraOf = (s) => (s.etimsVoid && s.etimsVoid.status !== "sent" ? s.etimsVoid : s.etims);
const kraOpen = (s) => ["pending", "failed"].includes(s.etims?.status) || ["pending", "failed"].includes(s.etimsVoid?.status);

// completed → part returned → returned; a voided sale stays voided
const saleState = (s) => {
  if (s.status === "voided") return { label: "Voided", tone: "red" };
  if (Number(s.returnedTotal) > 0) {
    const all = (s.lines || []).every((l) => Number(l.qtyReturned || 0) >= Number(l.qty) - 1e-9);
    return all ? { label: "Returned", tone: "slate" } : { label: "Part returned", tone: "amber" };
  }
  return { label: "Completed", tone: "green" };
};
const voidable = (s) => s.status === "completed" && !(Number(s.returnedTotal) > 0);
const returnable = (s) => s.status === "completed" && (s.lines || []).some((l) => Number(l.qtyReturned || 0) < Number(l.qty) - 1e-9);

const COLUMNS = [
  { label: "Date", width: "11%" },
  { label: "Receipt", width: "11%" },
  { label: "Customer" },
  { label: "Location", width: "12%" },
  { label: "Paid by", width: "13%" },
  { label: "Cashier", width: "12%" },
  { label: "Status", width: "9%" },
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
            <td className="px-2 py-1 text-right tabular-nums">
              {fmtQty(l.qty)}
              {l.qtyReturned > 0 && <span className="ml-1 text-amber-700" title="Returned">({fmtQty(l.qtyReturned)} back)</span>}
            </td>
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
      {sale.returnedTotal > 0 && (
        <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-amber-700"><span>Refunded for returns</span><span className="tabular-nums">-{fmtAmt(sale.returnedTotal)}</span></div>
      )}
      {sale.status === "voided" && (
        <p className="border-t border-slate-200 pt-1 text-red-700">
          Voided {fmtDateShort(sale.voidedAt)} by {personName(sale.voidedBy)}{sale.voidReason ? `: ${sale.voidReason}` : ""}
        </p>
      )}
      {sale.notes && <p className="border-t border-slate-200 pt-1 text-slate-600">{sale.notes}</p>}
      {sale.customerPin && <p className="border-t border-slate-200 pt-1 text-slate-600">Customer KRA PIN · {sale.customerPin}</p>}
      {[["KRA invoice", sale.etims], ["KRA void note", sale.etimsVoid]].filter(([, e]) => e).map(([k, e]) => (
        <p key={k} className="border-t border-slate-200 pt-1 text-slate-600" title={e.error || ""}>
          {k} · {e.status === "sent" ? <span className="font-semibold text-slate-900">{e.invoiceNumber || "sent"}</span> : <span className={e.status === "failed" ? "text-red-700" : "text-amber-700"}>{e.status}{e.error ? ` — ${e.error}` : ""}</span>}
        </p>
      ))}
    </div>
  </div>
);

const VoidModal = ({ sales, onClose, onDone }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const single = sales.length === 1 ? sales[0] : null;
  const { requestApproval, approvalModal } = useManagerApproval();
  // Without the void right a manager's PIN approves each void (a PIN approval is good for one action).
  const voidOne = async (s) => {
    const body = { voidReason: reason.trim() };
    try { return await inventoryApi.voidSale(s._id, body); }
    catch (err) {
      const action = approvalNeeded(err);
      if (!action) throw err;
      const approvalToken = await requestApproval(action, `Void ${s.receiptNumber} · KES ${fmtAmt(s.grandTotal)}`);
      if (!approvalToken) throw err;
      return inventoryApi.voidSale(s._id, { ...body, approvalToken });
    }
  };
  const submit = async () => {
    if (!reason.trim()) { toast.error("Enter the reason"); return; }
    setBusy(true);
    const results = [];
    for (const s of sales) results.push(await voidOne(s).then((v) => ({ status: "fulfilled", value: v }), (e) => ({ status: "rejected", reason: e })));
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
        <textarea autoFocus rows={3} className={textareaClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rung up by mistake" />
      </Field>
      {approvalModal}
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
  const [returning, setReturning] = useState(null); // sale id
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkRef = useRef(null);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.location, filters.status, filters.method, filters.etims, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    location: filters.location || undefined,
    status: filters.status || undefined,
    method: filters.method || undefined,
    etims: filters.etims || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.location, filters.status, filters.method, filters.etims, filters.from, filters.to, page, pageSize]);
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

  // ── selection (only completed sales with nothing returned can be voided) ──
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
  const textReceipt = useCallback(async (s) => {
    const phone = s.customerPhone || window.prompt("Customer's phone number");
    if (!phone) return;
    try {
      const r = await inventoryApi.smsReceipt(s._id, s.customerPhone ? {} : { phone });
      toast.success(`Receipt ${s.receiptNumber} texted to ${r?.phone || phone}`);
      reload();
    } catch (err) {
      toast.error(apiError(err, "Could not text the receipt"));
    }
  }, [reload]);

  const [resending, setResending] = useState(null); // sale id
  const resendKra = useCallback(async (s) => {
    setResending(s._id);
    try {
      const r = await inventoryApi.resendSaleEtims(s._id);
      if (r?.data?.etims?.status === "sent" && (!r.data.etimsVoid || r.data.etimsVoid.status === "sent")) toast.success(`${s.receiptNumber} sent to KRA`);
      else toast.warn(r?.message || "KRA has not accepted it yet");
      reload();
    } catch (err) {
      toast.error(apiError(err, "Could not resend to KRA"));
    } finally {
      setResending(null);
    }
  }, [reload]);

  const renderRow = useCallback((s) => {
    const methods = [...new Set((s.payments || []).map((p) => payLabel(p.method)))].join(" + ");
    const customer = [s.customerName, s.customerPhone].filter(Boolean).join(" · ");
    return (
      <>
        <td className={`${cell} truncate text-slate-600`}>{fmtDateShort(s.createdAt)}<span className="ml-1.5 text-slate-500">{fmtTime(s.createdAt)}</span></td>
        <td className={`${cell} truncate font-bold text-slate-900`}>{s.receiptNumber}<SentTags smsAt={s.smsSentAt} etims={kraOf(s)} /></td>
        <td className={`${cell} truncate normal-case`} title={[customer, s.notes].filter(Boolean).join(" · ")}>
          {customer ? <span className="font-semibold text-slate-900">{customer}</span> : <span className="text-slate-500">Walk-in</span>}
          <span className="ml-1.5 text-slate-500">· {s.lines?.length || 0} item{s.lines?.length === 1 ? "" : "s"}</span>
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{s.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{methods || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{personName(s.cashier)}</td>
        <td className={cell}>{(() => { const st = saleState(s); return <Pill tone={st.tone}>{st.label}</Pill>; })()}</td>
        <td className={`${cellLast} text-right font-bold tabular-nums ${s.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(s.grandTotal)}</td>
      </>
    );
  }, []);

  const renderActions = useCallback((s) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Print receipt" onClick={() => reprint(s)} className={actionBtn}><FaPrint size={12} /></button>
      {s.status === "completed" && <button type="button" title={s.smsSentAt ? `Text receipt again (last sent ${fmtDateShort(s.smsSentAt)})` : "Text receipt to the customer"} onClick={() => textReceipt(s)} className={actionBtn}><FaSms size={12} /></button>}
      {kraOpen(s) && <button type="button" title="Resend to KRA" disabled={resending === s._id} onClick={() => resendKra(s)} className={actionBtn}><FaCloudUploadAlt size={12} className={resending === s._id ? "animate-pulse" : ""} /></button>}
      {returnable(s) && <button type="button" title="Return items / refund" onClick={() => setReturning(s._id)} className={actionBtn}><FaUndoAlt size={11} /></button>}
      {voidable(s) && <button type="button" title="Void sale" onClick={() => setVoiding([s])} className={actionBtnDanger}><FaBan size={11} /></button>}
    </div>
  ), [reprint, textReceipt, resendKra, resending]);

  const renderExpanded = useCallback((s) => <SaleDetails sale={s} />, []);

  const byMethod = summary?.byPaymentMethod || {};
  const selCount = selected.size;
  const hasFilters = !!(filters.search || filters.location || filters.status || filters.method || filters.etims);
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
      summaryItems: [["Sales", String(summary?.count ?? 0)], ["Takings", `KES ${fmtAmt(summary?.grandTotal)}`], ...(summary?.refunds ? [["Refunds", `KES ${fmtAmt(summary.refunds)}`], ["Net takings", `KES ${fmtAmt(summary.netTakings)}`]] : []), ["VAT", `KES ${fmtAmt(summary?.totalVat)}`], ...Object.entries(byMethod).filter(([, v]) => v).map(([m, v]) => [payLabel(m), fmtAmt(v)])],
      columns: [
        { label: "Date", value: (s) => `${fmtDateShort(s.createdAt)} ${fmtTime(s.createdAt)}` },
        { label: "Receipt", bold: true, value: (s) => s.receiptNumber },
        { label: "Customer", value: (s) => [s.customerName || "Walk-in", s.customerPhone].filter(Boolean).join(" · ") },
        { label: "Items", align: "right", value: (s) => String(s.lines?.length || 0) },
        { label: "Paid by", value: (s) => [...new Set((s.payments || []).map((p) => payLabel(p.method)))].join(" + ") },
        { label: "Cashier", value: (s) => personName(s.cashier) },
        { label: "Status", value: (s) => saleState(s).label, tone: (s) => (done(s) ? "" : "neg") },
        { label: "Total (KES)", align: "right", bold: true, value: (s) => fmtAmt(s.grandTotal), sum: (s) => (done(s) ? Number(s.grandTotal || 0) : 0), format: fmtAmt },
      ],
      rows: pg.data,
      noun: ["sale", "sales"],
      notes: ["Totals count completed sales only; voided sales are listed for the record. Refunds are counted on the day the goods came back."],
    });
  };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Sales" value={summary?.count ?? 0} title="Completed sales for these dates and location" />
        <ListToolbar.Stat label="Takings" value={`KES ${fmtAmt(summary?.grandTotal)}`} />
        {summary?.refunds > 0 && (
          <>
            <ListToolbar.Stat label="Refunds" value={`KES ${fmtAmt(summary.refunds)}`} title={`${summary.refundCount} return(s) for these dates`} />
            <ListToolbar.Stat label="Net" value={`KES ${fmtAmt(summary.netTakings)}`} title="Takings less refunds" />
          </>
        )}
        <ListToolbar.Stat label="VAT" value={`KES ${fmtAmt(summary?.totalVat)}`} />
        {Object.entries(byMethod).filter(([, v]) => v).map(([m, v]) => (
          <ListToolbar.Stat key={m} label={payLabel(m)} value={fmtAmt(v)} />
        ))}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Receipt, customer, phone…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        <AppSelect value={filters.method} onChange={(v) => setF("method", v ?? "")} options={METHOD_OPTIONS} placeholder="Any payment" clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        {(filters.etims || rows.some((r) => r.etims)) && (
          <AppSelect value={filters.etims} onChange={(v) => setF("etims", v ?? "")} options={ETIMS_OPTIONS} placeholder="Any KRA status" clearable compact />
        )}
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
          actionsWidth="150px"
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
      {returning && (
        <ReturnModal
          saleId={returning}
          onClose={() => setReturning(null)}
          onDone={() => { setReturning(null); refresh(); }}
        />
      )}
    </InventoryShell>
  );
};

export default POSSalesHistory;
