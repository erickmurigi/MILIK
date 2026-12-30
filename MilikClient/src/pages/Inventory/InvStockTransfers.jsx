import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { FaBan, FaCheck, FaChevronDown, FaEdit, FaPlus, FaPrint, FaRedoAlt, FaTimes, FaTruck } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Section, Field, Pill, tableInputClass, cell, cellLast,
  actionBtn, actionBtnDanger, actionBtnOk, footerBtn, footerPrimary,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, fmtDateShort, personName } from "./invHelpers";
import { useStockPickers, useLocationOptions } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import SerialsBox from "./SerialsBox";
import PdfPreviewModal from "../../components/common/PdfPreviewModal";
import TextArea from "../../components/common/TextArea";

const NS = "/inventory/transfers";
const STATUS = {
  draft:              { label: "Draft", tone: "slate" },
  in_transit:         { label: "In transit", tone: "blue" },
  partially_received: { label: "Part received", tone: "amber" },
  received:           { label: "Received", tone: "green" },
  cancelled:          { label: "Cancelled", tone: "red" },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const CANCELLABLE = ["draft", "in_transit", "partially_received"];
const defaultFilters = () => ({ search: "", status: "", fromLocation: "", toLocation: "", from: "", to: "" });
const emptyLine = () => ({ product: "", qty: "", serials: [] });

const lineValue = (l) => Number(l.qtyDispatched || 0) * Number(l.unitCost || 0);
const transferValue = (t) => (t.lines || []).reduce((s, l) => s + lineValue(l), 0);

const COLUMNS = [
  { label: "Transfer", width: "11%" },
  { label: "From → To" },
  { label: "Items", align: "right", width: "6%" },
  { label: "Value", align: "right", width: "11%" },
  { label: "Dispatched", width: "15%" },
  { label: "Received", width: "15%" },
  { label: "Status", width: "11%" },
];

// ── Create / edit (drafts only) ──────────────────────────────────────────────
const TransferFormModal = ({ editing, onClose, onSaved }) => {
  const { locationOptions, trackedOptions, serialIds } = useStockPickers();
  const quick = useInvQuickCreate();
  const blank = () => ({ fromLocation: "", toLocation: "", notes: "", lines: [emptyLine()] });
  const [form, setForm] = useState(() => (editing ? {
    fromLocation: editing.fromLocation?._id || editing.fromLocation || "",
    toLocation: editing.toLocation?._id || editing.toLocation || "",
    notes: editing.notes || "",
    lines: (editing.lines || []).map((l) => ({ product: l.product?._id || l.product, qty: String(l.qtyDispatched), serials: l.serials || [] })),
  } : blank()));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i, k, v) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  // serial-tracked lines: pick the units at the sending location; the quantity is the number picked
  const isSer = (l) => serialIds.has(String(l.product));
  const setSerials = (i, list) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, serials: list, qty: list.length ? String(list.length) : "" } : l)) }));

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.fromLocation || !form.toLocation) { toast.error("Pick both locations"); return; }
    if (form.fromLocation === form.toLocation) { toast.error("From and To must be different locations"); return; }
    const lines = form.lines.filter((l) => l.product || l.qty);
    if (!lines.length) { toast.error("Add at least one item"); return; }
    if (!lines.every((l) => l.product && Number(l.qty) > 0)) { toast.error("Each line needs a product and a quantity above zero"); return; }
    if (new Set(lines.map((l) => l.product)).size !== lines.length) { toast.error("A product is listed twice: combine the quantities"); return; }
    const offCount = lines.find((l) => isSer(l) && l.serials.length !== Number(l.qty));
    if (offCount) { toast.error("Pick the serial numbers of each serial item"); return; }
    setSaving(true);
    const payload = {
      fromLocation: form.fromLocation,
      toLocation: form.toLocation,
      notes: form.notes.trim(),
      lines: lines.map((l) => ({ product: l.product, qtyDispatched: Number(l.qty), ...(isSer(l) ? { serials: l.serials } : {}) })),
    };
    try {
      if (editing) await inventoryApi.updateTransfer(editing._id, payload);
      else await inventoryApi.createTransfer(payload);
      toast.success(editing ? "Transfer updated" : "Transfer saved as draft");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not save the transfer"));
      setSaving(false);
    }
  };

  // a new "from" location clears the serials picked at the old one
  const pickFrom = (v) => setForm((f) => ({ ...f, fromLocation: v ?? "", lines: f.lines.map((l) => (isSer(l) ? { ...l, serials: [], qty: "" } : l)) }));

  return (
    <Modal
      title={editing ? `Edit transfer · ${editing.transferNumber}` : "New transfer"}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(blank())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-transfer-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save draft"}</button>
        </>
      }
    >
      <form id="inv-transfer-form" onSubmit={save} className="space-y-2">
        <Section title="Transfer">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="From" required>
              <AppSelect value={form.fromLocation} onChange={pickFrom} options={locationOptions} placeholder="Select…" searchable size="sm"
                createLabel="Add new location" onCreate={() => quick.open("location", { onCreated: (l) => pickFrom(l._id) })} />
            </Field>
            <Field label="To" required>
              <AppSelect value={form.toLocation} onChange={(v) => set("toLocation", v ?? "")} options={locationOptions.filter((o) => o.value !== form.fromLocation)} placeholder="Select…" searchable size="sm"
                createLabel="Add new location" onCreate={() => quick.open("location", { onCreated: (l) => set("toLocation", l._id) })} />
            </Field>
            <Field label="Notes" className="col-span-2">
              <TextArea maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional reason or reference" />
            </Field>
          </div>
        </Section>

        <Section title="Items" bodyClass="p-0">
          <table className="w-full table-fixed text-xs">
            <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-2 py-1.5 text-left">Product</th>
                <th className="w-32 px-2 py-1.5 text-right">Qty</th>
                <th className="w-9" />
              </tr>
            </thead>
            <tbody>
              {form.lines.map((l, i) => (
                <React.Fragment key={i}>
                <tr className="border-t border-slate-100">
                  <td className="px-2 py-1">
                    <AppSelect value={l.product} onChange={(v) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, product: v ?? "", serials: [] } : x)) }))} options={trackedOptions} placeholder="Search products…" searchable size="sm" />
                  </td>
                  <td className="px-2 py-1">
                    <input type="number" min="0" step="any" className={`${tableInputClass} text-right tabular-nums`} value={l.qty} readOnly={isSer(l)} title={isSer(l) ? "One per unit picked below" : undefined} onChange={(e) => setLine(i, "qty", e.target.value)} placeholder={isSer(l) ? "Pick units" : "0"} />
                  </td>
                  <td className="px-1 py-1 text-center">
                    {form.lines.length > 1 && (
                      <button type="button" title="Remove line" onClick={() => set("lines", form.lines.filter((_, j) => j !== i))} className={actionBtnDanger}><FaTimes size={11} /></button>
                    )}
                  </td>
                </tr>
                {isSer(l) && (
                  <tr className="bg-slate-50/60">
                    <td colSpan={3} className="px-2 pb-1.5 pt-0.5">
                      {form.fromLocation
                        ? <SerialsBox mode="pick" value={l.serials} onChange={(v) => setSerials(i, v)} product={l.product} location={form.fromLocation} label="Units to send" />
                        : <p className="text-[11px] text-slate-500">Pick the From location to choose the units.</p>}
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-slate-100 px-2 py-1.5">
            <button type="button" onClick={() => set("lines", [...form.lines, emptyLine()])} className="text-xs font-bold text-[#0B3B2E] hover:underline">+ Add line</button>
            <span className="text-[11px] text-slate-600">Stock moves at the average cost when you dispatch.</span>
          </div>
        </Section>
      </form>
      {quick.element}
    </Modal>
  );
};

// ── Receive ──────────────────────────────────────────────────────────────────
const ReceiveTransferModal = ({ transfer, onClose, onSaved }) => {
  const start = () => (transfer.lines || []).map((l) => {
    const pending = Math.max(0, Number(l.qtyDispatched || 0) - Number(l.qtyReceived || 0));
    // serial-tracked: the units still on their way, all ticked (untick what didn't arrive)
    const got = new Set(l.serialsReceived || []);
    const onWay = (l.serials || []).filter((x) => !got.has(x));
    return { lineId: l._id, name: l.product?.name || "-", sku: l.product?.sku || "", sent: Number(l.qtyDispatched || 0), got: Number(l.qtyReceived || 0), pending, now: String(pending), onWay, serials: onWay };
  });
  const [lines, setLines] = useState(start);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (saving) return;
    const bad = lines.find((l) => Number(l.now || 0) < 0 || Number(l.now || 0) > l.pending);
    if (bad) { toast.error(`${bad.name}: receive between 0 and ${fmtQty(bad.pending)}`); return; }
    if (!lines.some((l) => Number(l.now || 0) > 0)) { toast.error("Enter a quantity for at least one line"); return; }
    setSaving(true);
    try {
      await inventoryApi.receiveTransfer(transfer._id, { lines: lines.map((l) => ({ lineId: l.lineId, qtyReceived: Number(l.now || 0), ...(l.onWay.length ? { serials: l.serials } : {}) })) });
      toast.success("Transfer received");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not receive the transfer"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Receive · ${transfer.transferNumber}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={() => setLines(start())} className={footerBtn}>Reset</button>
          <button type="button" onClick={save} disabled={saving} className={footerPrimary}><FaCheck size={10} /> {saving ? "Posting…" : "Receive"}</button>
        </>
      }
    >
      <Section title={`${transfer.fromLocation?.name || "-"} → ${transfer.toLocation?.name || "-"}`} bodyClass="p-0">
        <table className="w-full table-fixed text-xs">
          <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-2 py-1.5 text-left">Product</th>
              <th className="w-20 px-2 py-1.5 text-right">Sent</th>
              <th className="w-20 px-2 py-1.5 text-right">Received</th>
              <th className="w-20 px-2 py-1.5 text-right">Pending</th>
              <th className="w-28 px-2 py-1.5 text-right">Receive now</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <React.Fragment key={l.lineId}>
              <tr className="border-t border-slate-100">
                <td className="truncate px-2 py-1" title={l.sku}><span className="font-semibold text-slate-900">{l.name}</span>{l.sku && <span className="ml-1.5 text-slate-500">· {l.sku}</span>}</td>
                <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.sent)}</td>
                <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.got)}</td>
                <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtQty(l.pending)}</td>
                <td className="px-2 py-1">
                  <input type="number" min="0" max={l.pending} step="any" disabled={!l.pending} readOnly={l.onWay.length > 0} className={`${tableInputClass} text-right tabular-nums`}
                    value={l.now} onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, now: e.target.value } : x)))} />
                </td>
              </tr>
              {l.onWay.length > 0 && l.pending > 0 && (
                <tr className="bg-slate-50/60">
                  <td colSpan={5} className="px-2 pb-1.5 pt-0.5">
                    <SerialsBox mode="pick" value={l.serials} options={l.onWay} label="Units that arrived"
                      onChange={(v) => setLines((p) => p.map((x, j) => (j === i ? { ...x, serials: v, now: String(v.length) } : x)))} />
                  </td>
                </tr>
              )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </Section>
    </Modal>
  );
};

// ── Page ─────────────────────────────────────────────────────────────────────
const InvStockTransfers = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const business = activeBusinessId(currentCompany);
  const confirm = useConfirm();
  const { locationOptions } = useLocationOptions();

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [selected, setSelected] = useState(() => new Set());
  const [form, setForm] = useState(null); // null | { editing }
  const [pdfTr, setPdfTr] = useState(null);
  const [receiving, setReceiving] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const bulkRef = useRef(null);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.status, filters.fromLocation, filters.toLocation, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    status: filters.status || undefined,
    fromLocation: filters.fromLocation || undefined,
    toLocation: filters.toLocation || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.status, filters.fromLocation, filters.toLocation, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.transfers(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load transfers"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  // ── row actions ──
  const dispatch = useCallback(async (t) => {
    if (!(await confirm({ title: "Dispatch transfer", message: `Dispatch ${t.transferNumber}? The stock leaves ${t.fromLocation?.name || "the source location"} now.`, confirmText: "Dispatch" }))) return;
    try {
      await inventoryApi.dispatchTransfer(t._id);
      toast.success("Transfer dispatched");
      reload();
    } catch (err) { toast.error(apiError(err, "Could not dispatch the transfer")); }
  }, [confirm, reload]);

  const cancelOne = useCallback(async (t) => {
    const moved = t.status !== "draft";
    if (!(await confirm({
      title: "Cancel transfer",
      message: moved ? `Cancel ${t.transferNumber}? Stock not yet received goes back to ${t.fromLocation?.name || "the source location"}.` : `Cancel ${t.transferNumber}?`,
      confirmText: "Cancel transfer",
      isDangerous: true,
    }))) return;
    try {
      await inventoryApi.cancelTransfer(t._id);
      toast.success("Transfer cancelled");
      reload();
    } catch (err) { toast.error(apiError(err, "Could not cancel the transfer")); }
  }, [confirm, reload]);

  const bulkCancel = async () => {
    setBulkOpen(false);
    const ids = rows.filter((r) => selected.has(r._id) && CANCELLABLE.includes(r.status)).map((r) => r._id);
    if (!ids.length) { toast.info("None of the selected transfers can be cancelled"); return; }
    if (!(await confirm({ title: "Cancel transfers", message: `Cancel ${ids.length} transfer(s)? Stock not yet received goes back to where it came from.`, confirmText: "Cancel transfers", isDangerous: true }))) return;
    setWorking(true);
    const results = await Promise.allSettled(ids.map((id) => inventoryApi.cancelTransfer(id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (ids.length - failed) toast.success(`${ids.length - failed} transfer(s) cancelled`);
    if (failed) toast.error(`${failed} transfer(s) could not be cancelled`);
    setSelected(new Set());
    setWorking(false);
    reload();
  };

  // ── selection ──
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r._id));
  const someChecked = rows.some((r) => selected.has(r._id));
  const toggleRow = useCallback((row) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(row._id)) next.delete(row._id); else next.add(row._id);
    return next;
  }), []);
  const toggleAll = useCallback(() => setSelected((prev) => {
    const next = new Set(prev);
    if (rows.every((r) => next.has(r._id))) rows.forEach((r) => next.delete(r._id));
    else rows.forEach((r) => next.add(r._id));
    return next;
  }), [rows]);

  // ── table ──
  const renderRow = useCallback((t) => {
    const s = STATUS[t.status] || { label: t.status, tone: "slate" };
    return (
      <>
        <td className={`${cell} truncate font-bold text-slate-900`} title={`Created ${fmtDateShort(t.createdAt)}`}>{t.transferNumber}</td>
        <td className={`${cell} truncate normal-case`} title={t.notes || undefined}>
          <span className="font-semibold text-slate-900">{t.fromLocation?.name || "-"}</span>
          <span className="mx-1.5 text-slate-400">→</span>
          <span className="font-semibold text-slate-900">{t.toLocation?.name || "-"}</span>
          {t.notes && <span className="ml-1.5 font-normal text-slate-500">· {t.notes}</span>}
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{(t.lines || []).length}</td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{t.status === "draft" ? <span className="font-normal text-slate-400">-</span> : fmtAmt(transferValue(t))}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>
          {t.dispatchedAt ? <>{fmtDateShort(t.dispatchedAt)}{personName(t.dispatchedBy) !== "-" && <span className="ml-1.5 text-slate-500">· {personName(t.dispatchedBy)}</span>}</> : "-"}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>
          {t.receivedAt ? <>{fmtDateShort(t.receivedAt)}{personName(t.receivedBy) !== "-" && <span className="ml-1.5 text-slate-500">· {personName(t.receivedBy)}</span>}</> : "-"}
        </td>
        <td className={cellLast}><Pill tone={s.tone}>{s.label}</Pill></td>
      </>
    );
  }, []);

  const renderActions = useCallback((t) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Print transfer note" onClick={() => setPdfTr(t)} className={actionBtn}><FaPrint size={11} /></button>
      {t.status === "draft" && <button type="button" title="Dispatch" onClick={() => dispatch(t)} className={actionBtnOk}><FaTruck size={12} /></button>}
      {t.status === "draft" && <button type="button" title="Edit" onClick={() => setForm({ editing: t })} className={actionBtn}><FaEdit size={12} /></button>}
      {["in_transit", "partially_received"].includes(t.status) && <button type="button" title="Receive" onClick={() => setReceiving(t)} className={actionBtnOk}><FaCheck size={12} /></button>}
      {CANCELLABLE.includes(t.status) && <button type="button" title="Cancel" onClick={() => cancelOne(t)} className={actionBtnDanger}><FaBan size={11} /></button>}
    </div>
  ), [dispatch, cancelOne]);

  const renderExpanded = useCallback((t) => (
    <table className="w-full max-w-3xl table-fixed border border-slate-200 bg-white text-[11px]">
      <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
        <tr>
          <th className="px-2 py-1 text-left">Product</th>
          <th className="w-24 px-2 py-1 text-right">Sent</th>
          <th className="w-20 px-2 py-1 text-right">Received</th>
          <th className="w-24 px-2 py-1 text-right">Unit cost</th>
          <th className="w-28 px-2 py-1 text-right">Value</th>
        </tr>
      </thead>
      <tbody className="normal-case">
        {(t.lines || []).map((l) => (
          <tr key={l._id} className="border-t border-slate-100">
            <td className="truncate px-2 py-1"><span className="font-semibold text-slate-900">{l.product?.name || "-"}</span>{l.product?.sku && <span className="ml-1.5 text-slate-500">· {l.product.sku}</span>}</td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qtyDispatched)} <span className="text-slate-500">{l.product?.unitOfMeasure}</span></td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qtyReceived)}</td>
            <td className="px-2 py-1 text-right tabular-nums">{t.status === "draft" ? "-" : fmtAmt(l.unitCost)}</td>
            <td className="px-2 py-1 text-right font-semibold tabular-nums">{t.status === "draft" ? "-" : fmtAmt(lineValue(l))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ), []);

  const hasFilters = Object.values(filters).some(Boolean);
  const selCount = selected.size;

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Transfers" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Drafts" value={summary.draft} title="Saved but not yet dispatched" />}
        {summary && <ListToolbar.Stat label="In transit" value={summary.inTransit} tone={summary.inTransit > 0 ? "warn" : "neutral"} title="Dispatched, not yet fully received" />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[120px]" placeholder="Transfer no…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <AppSelect value={filters.fromLocation} onChange={(v) => setF("fromLocation", v ?? "")} options={locationOptions} placeholder="Any from" searchable clearable compact />
        <AppSelect value={filters.toLocation} onChange={(v) => setF("toLocation", v ?? "")} options={locationOptions} placeholder="Any to" searchable clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button ref={bulkRef} onClick={() => setBulkOpen((o) => !o)} icon={FaChevronDown} variant="outline" disabled={!selCount || working}>Actions</ListToolbar.Button>
        <ListToolbar.Menu open={bulkOpen} onClose={() => setBulkOpen(false)} anchorRef={bulkRef}>
          <ListToolbar.MenuItem icon={FaBan} className="text-red-700" onClick={bulkCancel}>Cancel</ListToolbar.MenuItem>
        </ListToolbar.Menu>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setForm({ editing: null })} icon={FaPlus}>New Transfer</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="960px"
          actionsWidth="136px"
          empty={hasFilters ? "No transfers match these filters." : "No transfers yet. Click New Transfer to move stock between locations."}
          renderRow={renderRow}
          renderActions={renderActions}
          renderExpanded={renderExpanded}
          checkboxes
          allChecked={allChecked}
          someChecked={someChecked && !allChecked}
          onCheckAll={toggleAll}
          isChecked={(r) => selected.has(r._id)}
          onCheckRow={toggleRow}
          onRowClick={toggleRow}
          isSelected={(r) => selected.has(r._id)}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="transfers"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
          leftExtra={selCount ? <ListToolbar.Stat label="Selected" value={selCount} /> : null}
        />
      </div>

      {form && <TransferFormModal editing={form.editing} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
      {receiving && <ReceiveTransferModal transfer={receiving} onClose={() => setReceiving(null)} onSaved={() => { setReceiving(null); reload(); }} />}
      <PdfPreviewModal
        open={!!pdfTr}
        path={pdfTr ? `/inventory/transfers/${pdfTr._id}/pdf` : ""}
        title="Stock Transfer"
        subtitle={pdfTr ? `${pdfTr.transferNumber} · ${pdfTr.fromLocation?.name || ""} → ${pdfTr.toLocation?.name || ""}` : ""}
        fallbackFilename={pdfTr ? `Stock Transfer ${pdfTr.transferNumber}.pdf` : "Stock Transfer.pdf"}
        errorMessage="Could not load the transfer note PDF"
        onClose={() => setPdfTr(null)}
      />
    </InventoryShell>
  );
};

export default InvStockTransfers;
