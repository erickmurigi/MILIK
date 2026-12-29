import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  FaBan, FaCheck, FaChevronDown, FaEdit, FaHistory, FaMoneyBillWave, FaPaperPlane, FaPlus, FaPrint, FaRedoAlt, FaTimes, FaUndo,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage, todayISO } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Section, Field, Pill, inputClass, tableInputClass, cell, cellLast,
  actionBtn, actionBtnDanger, actionBtnOk, footerBtn, footerPrimary, footerDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, fmtDateShort, personName } from "./invHelpers";
import { useStockPickers } from "./invStockPickers";
import PdfPreviewModal from "../../components/common/PdfPreviewModal";

const NS = "/inventory/purchase-orders";
const STATUS = {
  draft:              { label: "Draft", tone: "slate" },
  sent:               { label: "Sent", tone: "blue" },
  partially_received: { label: "Part received", tone: "amber" },
  received:           { label: "Received", tone: "green" },
  cancelled:          { label: "Cancelled", tone: "red" },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const EDITABLE = ["draft", "sent"];
const RECEIVABLE = ["draft", "sent", "partially_received"];
const CANCELLABLE = ["draft", "sent", "partially_received"];
const defaultFilters = () => ({ search: "", status: "", location: "", from: "", to: "" });
const emptyLine = () => ({ product: "", qty: "", unitCost: "" });

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const receiptValue = (r) => (r.lines || []).reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitCost || 0), 0);
const receivedValue = (po) => r2((po.receipts || []).filter((r) => r.status === "active").reduce((s, r) => s + receiptValue(r), 0));
const listOf = (d) => (Array.isArray(d) ? d : d?.data ?? []);
const smallTable = "w-full table-fixed text-xs";
const smallHead = "bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600";

const useSuppliers = () => {
  const { data: suppliers = [] } = useQuery({
    queryKey: ["inv-suppliers-ref", "picker"],
    queryFn: async () => listOf(await inventoryApi.listSuppliers({ active: true, limit: 1000 })),
    staleTime: 5 * 60_000,
  });
  return useMemo(() => suppliers.map((s) => ({ value: s._id, label: s.name })), [suppliers]);
};

// ── Create / edit (draft or sent) ────────────────────────────────────────────
const PoFormModal = ({ editing, initialLines, onClose, onSaved }) => {
  const supplierOptions = useSuppliers();
  const { products, locationOptions } = useStockPickers();
  const productOptions = useMemo(() => products.map((p) => ({ value: p._id, label: p.sku ? `${p.name} · ${p.sku}` : p.name })), [products]);
  const blank = () => ({
    supplier: "", location: locationOptions.length === 1 ? locationOptions[0].value : "", expectedDate: "", notes: "",
    lines: initialLines?.length
      ? initialLines.map((l) => ({ product: l.product, qty: l.qty ? String(l.qty) : "", unitCost: l.unitCost != null ? String(l.unitCost) : "" }))
      : [emptyLine()],
  });
  const [form, setForm] = useState(() => (editing ? {
    supplier: editing.supplier?._id || editing.supplier || "",
    location: editing.location?._id || editing.location || "",
    expectedDate: editing.expectedDate ? String(editing.expectedDate).slice(0, 10) : "",
    notes: editing.notes || "",
    lines: (editing.lines || []).map((l) => ({ product: l.product?._id || l.product, qty: String(l.qtyOrdered), unitCost: String(l.unitCost ?? "") })),
  } : blank()));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i, k, v) => setForm((f) => ({
    ...f,
    lines: f.lines.map((l, j) => {
      if (j !== i) return l;
      if (k === "product") {
        const p = products.find((x) => x._id === v);
        return { ...l, product: v ?? "", unitCost: l.unitCost === "" && p ? String(p.costPrice ?? "") : l.unitCost };
      }
      return { ...l, [k]: v };
    }),
  }));
  const total = form.lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitCost || 0), 0);

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.supplier) { toast.error("Pick the supplier"); return; }
    if (!form.location) { toast.error("Pick the receiving location"); return; }
    const lines = form.lines.filter((l) => l.product || l.qty);
    if (!lines.length) { toast.error("Add at least one item"); return; }
    if (!lines.every((l) => l.product && Number(l.qty) > 0)) { toast.error("Each line needs a product and a quantity above zero"); return; }
    if (lines.some((l) => Number(l.unitCost || 0) < 0)) { toast.error("Unit cost cannot be negative"); return; }
    if (new Set(lines.map((l) => l.product)).size !== lines.length) { toast.error("A product is listed twice: combine the quantities"); return; }
    setSaving(true);
    const payload = {
      supplier: form.supplier,
      location: form.location,
      expectedDate: form.expectedDate || (editing ? null : undefined),
      notes: form.notes.trim(),
      lines: lines.map((l) => ({ product: l.product, qtyOrdered: Number(l.qty), unitCost: Number(l.unitCost || 0) })),
    };
    try {
      if (editing) await inventoryApi.updatePurchaseOrder(editing._id, payload);
      else await inventoryApi.createPurchaseOrder(payload);
      toast.success(editing ? "Purchase order updated" : "Purchase order saved as draft");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not save the purchase order"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit purchase order · ${editing.poNumber}` : "New purchase order"}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(blank())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-po-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save order"}</button>
        </>
      }
    >
      <form id="inv-po-form" onSubmit={save} className="space-y-2">
        <Section title="Order">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Supplier" required>
              <AppSelect value={form.supplier} onChange={(v) => set("supplier", v ?? "")} options={supplierOptions} placeholder="Select…" searchable size="sm" />
            </Field>
            <Field label="Receive into" required>
              <AppSelect value={form.location} onChange={(v) => set("location", v ?? "")} options={locationOptions} placeholder="Select…" searchable size="sm" />
            </Field>
            <Field label="Expected delivery">
              <input type="date" className={inputClass} value={form.expectedDate} onChange={(e) => set("expectedDate", e.target.value)} />
            </Field>
            <Field label="Notes">
              <input className={inputClass} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional" />
            </Field>
          </div>
        </Section>

        <Section title="Items" bodyClass="p-0">
          <table className={smallTable}>
            <thead className={smallHead}>
              <tr>
                <th className="px-2 py-1.5 text-left">Product</th>
                <th className="w-24 px-2 py-1.5 text-right">Qty</th>
                <th className="w-32 px-2 py-1.5 text-right">Unit cost</th>
                <th className="w-28 px-2 py-1.5 text-right">Line total</th>
                <th className="w-9" />
              </tr>
            </thead>
            <tbody>
              {form.lines.map((l, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="px-2 py-1">
                    <AppSelect value={l.product} onChange={(v) => setLine(i, "product", v)} options={productOptions} placeholder="Search products…" searchable size="sm" />
                  </td>
                  <td className="px-2 py-1">
                    <input type="number" min="0" step="any" className={`${tableInputClass} text-right tabular-nums`} value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} placeholder="0" />
                  </td>
                  <td className="px-2 py-1">
                    <CurrencyInput prefix={null} value={l.unitCost} onChange={(e) => setLine(i, "unitCost", e.target.value)} inputClassName={`${tableInputClass} text-right tabular-nums`} />
                  </td>
                  <td className="px-2 py-1 text-right font-semibold tabular-nums text-slate-900">{fmtAmt(Number(l.qty || 0) * Number(l.unitCost || 0))}</td>
                  <td className="px-1 py-1 text-center">
                    {form.lines.length > 1 && (
                      <button type="button" title="Remove line" onClick={() => set("lines", form.lines.filter((_, j) => j !== i))} className={actionBtnDanger}><FaTimes size={11} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-slate-100 px-2 py-1.5">
            <button type="button" onClick={() => set("lines", [...form.lines, emptyLine()])} className="text-xs font-bold text-[#0B3B2E] hover:underline">+ Add line</button>
            <span className="text-xs text-slate-700">Order total <span className="ml-2 text-sm font-black tabular-nums text-slate-900">KES {fmtAmt(total)}</span></span>
          </div>
        </Section>
      </form>
    </Modal>
  );
};

// ── Receive goods ────────────────────────────────────────────────────────────
const ReceiveGoodsModal = ({ po, onClose, onSaved }) => {
  const start = () => (po.lines || []).map((l) => {
    const pending = Math.max(0, Number(l.qtyOrdered || 0) - Number(l.qtyReceived || 0));
    return { lineId: l._id, name: l.product?.name || "-", sku: l.product?.sku || "", ordered: Number(l.qtyOrdered || 0), got: Number(l.qtyReceived || 0), pending, now: String(pending), unitCost: String(l.unitCost ?? "") };
  });
  const [lines, setLines] = useState(start);
  const [grnRef, setGrnRef] = useState("");
  const [saving, setSaving] = useState(false);
  const setLine = (i, k, v) => setLines((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const value = lines.reduce((s, l) => s + Number(l.now || 0) * Number(l.unitCost || 0), 0);

  const save = async () => {
    if (saving) return;
    const bad = lines.find((l) => Number(l.now || 0) < 0 || Number(l.now || 0) > l.pending);
    if (bad) { toast.error(`${bad.name}: receive between 0 and ${fmtQty(bad.pending)}`); return; }
    if (lines.some((l) => Number(l.unitCost || 0) < 0)) { toast.error("Unit cost cannot be negative"); return; }
    if (!lines.some((l) => Number(l.now || 0) > 0)) { toast.error("Enter a quantity for at least one line"); return; }
    setSaving(true);
    try {
      await inventoryApi.receiveGoods(po._id, {
        grnRef: grnRef.trim(),
        lines: lines.map((l) => ({ lineId: l.lineId, qtyReceived: Number(l.now || 0), unitCost: Number(l.unitCost || 0) })),
      });
      toast.success("Goods received and stock updated");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not receive the goods"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Receive goods · ${po.poNumber}`}
      onClose={onClose}
      extraWide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={() => { setLines(start()); setGrnRef(""); }} className={footerBtn}>Reset</button>
          <button type="button" onClick={save} disabled={saving} className={footerPrimary}><FaCheck size={10} /> {saving ? "Posting…" : `Receive · KES ${fmtAmt(value)}`}</button>
        </>
      }
    >
      <div className="space-y-2">
        <Section title="Delivery">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Supplier"><div className="flex h-7 items-center truncate border border-slate-200 bg-slate-50 px-2.5 text-sm text-slate-800">{po.supplier?.name || "-"}</div></Field>
            <Field label="Into"><div className="flex h-7 items-center truncate border border-slate-200 bg-slate-50 px-2.5 text-sm text-slate-800">{po.location?.name || "-"}</div></Field>
            <Field label="Delivery note / GRN" className="col-span-2">
              <input className={inputClass} value={grnRef} onChange={(e) => setGrnRef(e.target.value)} placeholder="Optional, e.g. DN-00123" />
            </Field>
          </div>
        </Section>
        <Section title="Items" bodyClass="p-0">
          <table className={smallTable}>
            <thead className={smallHead}>
              <tr>
                <th className="px-2 py-1.5 text-left">Product</th>
                <th className="w-20 px-2 py-1.5 text-right">Ordered</th>
                <th className="w-20 px-2 py-1.5 text-right">Received</th>
                <th className="w-20 px-2 py-1.5 text-right">Pending</th>
                <th className="w-28 px-2 py-1.5 text-right">Receive now</th>
                <th className="w-32 px-2 py-1.5 text-right">Unit cost</th>
                <th className="w-28 px-2 py-1.5 text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.lineId} className="border-t border-slate-100">
                  <td className="truncate px-2 py-1" title={l.sku}><span className="font-semibold text-slate-900">{l.name}</span>{l.sku && <span className="ml-1.5 text-slate-500">· {l.sku}</span>}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.ordered)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.got)}</td>
                  <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtQty(l.pending)}</td>
                  <td className="px-2 py-1">
                    <input type="number" min="0" max={l.pending} step="any" disabled={!l.pending} className={`${tableInputClass} text-right tabular-nums`} value={l.now} onChange={(e) => setLine(i, "now", e.target.value)} />
                  </td>
                  <td className="px-2 py-1">
                    <CurrencyInput prefix={null} value={l.unitCost} disabled={!l.pending} onChange={(e) => setLine(i, "unitCost", e.target.value)} inputClassName={`${tableInputClass} text-right tabular-nums`} />
                  </td>
                  <td className="px-2 py-1 text-right font-semibold tabular-nums text-slate-900">{fmtAmt(Number(l.now || 0) * Number(l.unitCost || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    </Modal>
  );
};

// ── Receipts: history, cancel one, cancel all ────────────────────────────────
const ReceiptsModal = ({ po: initial, onClose, onChanged }) => {
  const confirm = useConfirm();
  const [po, setPo] = useState(initial);
  const [cancelling, setCancelling] = useState(null); // receipt id with the reason box open
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const receipts = po.receipts || [];
  const canReverseAll = ["received", "partially_received"].includes(po.status);

  const refresh = async () => {
    onChanged();
    try { setPo(await inventoryApi.getPurchaseOrder(po._id)); } catch { /* list reload still shows the change */ }
  };

  const cancelReceipt = async (receiptId) => {
    if (!reason.trim()) { toast.error("Enter the reason"); return; }
    setBusy(true);
    try {
      await inventoryApi.cancelReceipt(po._id, receiptId, { cancelReason: reason.trim() });
      toast.success("Receipt cancelled and stock reversed");
      setCancelling(null);
      setReason("");
      await refresh();
    } catch (err) {
      toast.error(apiError(err, "Could not cancel the receipt"));
    } finally { setBusy(false); }
  };

  const cancelAll = async () => {
    if (!(await confirm({
      title: "Reverse all receiving",
      message: `Reverse everything received on ${po.poNumber}? The stock comes back out and the supplier payable is reversed. The order goes back to Sent.`,
      confirmText: "Reverse all",
      isDangerous: true,
    }))) return;
    setBusy(true);
    try {
      await inventoryApi.cancelAllReceiving(po._id);
      toast.success("All receiving reversed");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not reverse the receiving"));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Receipts · ${po.poNumber}`}
      onClose={onClose}
      wide
      footer={
        <>
          {canReverseAll && <button type="button" onClick={cancelAll} disabled={busy} className={footerDanger}><FaUndo size={10} /> Reverse all receiving</button>}
          <button type="button" onClick={onClose} className={footerBtn}>Close</button>
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-xs text-slate-700">
          <span className="font-semibold text-slate-900">{po.supplier?.name || "-"}</span>
          <span className="ml-1.5 text-slate-500">· {po.location?.name || "-"}</span>
          <span className="ml-2"><Pill tone={STATUS[po.status]?.tone}>{STATUS[po.status]?.label || po.status}</Pill></span>
        </p>
        {!receipts.length && (
          <div className="border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-700">
            No receipt records on this order (it was received before receipts were tracked). Use Reverse all receiving to take the stock back out.
          </div>
        )}
        {receipts.map((r) => {
          const active = r.status === "active";
          return (
            <Section
              key={r._id}
              bodyClass="p-0"
              title={
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <Pill tone={active ? "green" : "red"}>{active ? "Active" : "Cancelled"}</Pill>
                  <span className="font-semibold text-slate-900">{new Date(r.receivedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
                  {r.grnRef && <span className="text-slate-500">· GRN {r.grnRef}</span>}
                  {!active && r.cancelReason && <span className="truncate text-slate-500">· {r.cancelReason}</span>}
                </div>
              }
              right={active && (cancelling === r._id ? (
                <div className="flex items-center gap-1">
                  <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" className="h-6 w-48 border border-slate-300 bg-white px-2 text-xs outline-none focus:border-[#0B3B2E]" />
                  <button type="button" disabled={busy || !reason.trim()} onClick={() => cancelReceipt(r._id)} className="h-6 bg-red-600 px-2 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50">Confirm</button>
                  <button type="button" onClick={() => { setCancelling(null); setReason(""); }} className="h-6 border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Back</button>
                </div>
              ) : (
                <button type="button" onClick={() => { setCancelling(r._id); setReason(""); }} className="h-6 border border-red-200 bg-white px-2 text-[11px] font-bold text-red-700 hover:bg-red-50">Cancel receipt</button>
              ))}
            >
              <table className={smallTable}>
                <thead className={smallHead}>
                  <tr>
                    <th className="px-2 py-1 text-left">Product</th>
                    <th className="w-24 px-2 py-1 text-right">Qty</th>
                    <th className="w-28 px-2 py-1 text-right">Unit cost</th>
                    <th className="w-28 px-2 py-1 text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.lines || []).map((l) => (
                    <tr key={l._id} className={`border-t border-slate-100 ${active ? "" : "text-slate-500 line-through"}`}>
                      <td className="truncate px-2 py-1">{l.product?.name || "-"}{l.product?.sku && <span className="ml-1.5 text-slate-500">· {l.product.sku}</span>}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qty)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{fmtAmt(l.unitCost)}</td>
                      <td className="px-2 py-1 text-right font-semibold tabular-nums">{fmtAmt(Number(l.qty) * Number(l.unitCost))}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-slate-200 bg-slate-50">
                    <td colSpan={3} className="px-2 py-1 text-right text-[10px] font-black uppercase tracking-wide text-slate-600">Receipt total</td>
                    <td className="px-2 py-1 text-right font-black tabular-nums text-slate-900">{fmtAmt(receiptValue(r))}</td>
                  </tr>
                </tbody>
              </table>
            </Section>
          );
        })}
      </div>
    </Modal>
  );
};

// ── Pay supplier ─────────────────────────────────────────────────────────────
const PaySupplierModal = ({ po, onClose, onChanged }) => {
  const confirm = useConfirm();
  const blank = () => ({ amount: "", cashbookAccountId: "", paymentDate: todayISO(), reference: "", notes: "" });
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [voidingId, setVoidingId] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data: cashbooks = [] } = useQuery({
    queryKey: ["inv-cashbook-accounts"],
    queryFn: () => inventoryApi.listCashbookAccounts(),
    staleTime: 10 * 60_000,
  });
  const cashbookOptions = useMemo(() => listOf(cashbooks).map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })), [cashbooks]);
  const { data: payments = [], isFetching, refetch } = useQuery({
    queryKey: ["inv-po-payments", po._id],
    queryFn: async () => listOf(await inventoryApi.listSupplierPayments({ purchaseOrder: po._id, limit: 1000 })),
    staleTime: 0,
  });

  const received = receivedValue(po);
  const paid = r2(payments.filter((p) => p.status === "confirmed").reduce((s, p) => s + Number(p.amount || 0), 0));
  const owed = Math.max(0, r2(received - paid));
  // pre-fill what is still owed once the payments have loaded
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || isFetching) return;
    prefilled.current = true;
    if (owed > 0) setForm((f) => (f.amount ? f : { ...f, amount: String(owed) }));
  }, [isFetching, owed]);

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const amount = Number(form.amount || 0);
    if (!(amount > 0)) { toast.error("Enter an amount above zero"); return; }
    if (!form.cashbookAccountId) { toast.error("Pick the account you paid from"); return; }
    if (!form.paymentDate) { toast.error("Enter the payment date"); return; }
    if (amount > owed + 0.005 && !(await confirm({ title: "Pay more than owed?", message: `KES ${fmtAmt(amount)} is more than the KES ${fmtAmt(owed)} owed on goods received so far. Record it anyway?`, confirmText: "Record payment" }))) return;
    setSaving(true);
    try {
      await inventoryApi.createSupplierPayment({
        supplier: po.supplier?._id || po.supplier,
        purchaseOrder: po._id,
        amount,
        cashbookAccountId: form.cashbookAccountId,
        paymentDate: form.paymentDate,
        reference: form.reference.trim(),
        notes: form.notes.trim(),
      });
      toast.success("Payment recorded");
      setForm((f) => ({ ...blank(), cashbookAccountId: f.cashbookAccountId }));
      refetch();
      onChanged();
    } catch (err) {
      toast.error(apiError(err, "Could not record the payment"));
    } finally { setSaving(false); }
  };

  const voidPayment = async (p) => {
    if (!(await confirm({ title: "Void payment", message: `Void ${p.paymentNumber} (KES ${fmtAmt(p.amount)})? Its journal is reversed.`, confirmText: "Void", isDangerous: true }))) return;
    setVoidingId(p._id);
    try {
      await inventoryApi.voidSupplierPayment(p._id);
      toast.success("Payment voided");
      refetch();
      onChanged();
    } catch (err) {
      toast.error(apiError(err, "Could not void the payment"));
    } finally { setVoidingId(null); }
  };

  return (
    <Modal
      title={`Pay supplier · ${po.poNumber}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Close</button>
          <button type="submit" form="inv-pay-form" disabled={saving} className={footerPrimary}><FaMoneyBillWave size={10} /> {saving ? "Posting…" : "Record payment"}</button>
        </>
      }
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <ListToolbar.Stat label="Supplier" value={po.supplier?.name || "-"} />
          <ListToolbar.Stat label="Goods received" value={`KES ${fmtAmt(received)}`} />
          <ListToolbar.Stat label="Paid" value={`KES ${fmtAmt(paid)}`} />
          <ListToolbar.Stat label="Owed" value={`KES ${fmtAmt(owed)}`} tone={owed > 0 ? "warn" : "neutral"} />
        </div>

        <Section title="Record payment">
          <form id="inv-pay-form" onSubmit={save} className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Amount" required>
              <CurrencyInput value={form.amount} onChange={(e) => set("amount", e.target.value)} />
            </Field>
            <Field label="Date" required>
              <input type="date" className={inputClass} value={form.paymentDate} onChange={(e) => set("paymentDate", e.target.value)} />
            </Field>
            <Field label="Paid from" required className="col-span-2">
              <AppSelect value={form.cashbookAccountId} onChange={(v) => set("cashbookAccountId", v ?? "")} options={cashbookOptions} placeholder="Cash, bank or M-Pesa account" searchable size="sm" />
            </Field>
            <Field label="Reference" className="col-span-2">
              <input className={inputClass} value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="Cheque / M-Pesa / EFT ref" />
            </Field>
            <Field label="Notes" className="col-span-2">
              <input className={inputClass} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional" />
            </Field>
          </form>
        </Section>

        <Section title="Payments on this order" bodyClass="p-0">
          {!payments.length ? (
            <p className="px-3 py-2 text-xs text-slate-600">{isFetching ? "Loading…" : "No payments yet."}</p>
          ) : (
            <table className={smallTable}>
              <thead className={smallHead}>
                <tr>
                  <th className="w-28 px-2 py-1 text-left">Payment</th>
                  <th className="w-24 px-2 py-1 text-left">Date</th>
                  <th className="px-2 py-1 text-left">Paid from</th>
                  <th className="w-28 px-2 py-1 text-right">Amount</th>
                  <th className="w-20 px-2 py-1 text-left">Status</th>
                  <th className="w-9" />
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p._id} className="border-t border-slate-100">
                    <td className="truncate px-2 py-1 font-semibold text-slate-900">{p.paymentNumber}</td>
                    <td className="px-2 py-1 text-slate-700">{fmtDateShort(p.paymentDate)}</td>
                    <td className="truncate px-2 py-1 text-slate-700" title={p.reference || undefined}>
                      {p.cashbookAccountId?.name || p.cashbookAccountName || "-"}{p.reference && <span className="ml-1.5 text-slate-500">· {p.reference}</span>}
                    </td>
                    <td className={`px-2 py-1 text-right font-semibold tabular-nums ${p.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(p.amount)}</td>
                    <td className="px-2 py-1"><Pill tone={p.status === "voided" ? "red" : "green"}>{p.status === "voided" ? "Voided" : "Paid"}</Pill></td>
                    <td className="px-1 py-1 text-center">
                      {p.status === "confirmed" && (
                        <button type="button" title="Void" disabled={voidingId === p._id} onClick={() => voidPayment(p)} className={actionBtnDanger}><FaBan size={11} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    </Modal>
  );
};

// ── Page ─────────────────────────────────────────────────────────────────────
const COLUMNS = [
  { label: "PO", width: "10%" },
  { label: "Supplier" },
  { label: "Receive into", width: "13%" },
  { label: "Ordered", width: "11%" },
  { label: "Total", align: "right", width: "10%" },
  { label: "Received", align: "right", width: "10%" },
  { label: "Owed", align: "right", width: "10%" },
  { label: "Status", width: "10%" },
];

const InvPurchaseOrders = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const business = activeBusinessId(currentCompany);
  const confirm = useConfirm();
  const location = useLocation();
  const navigate = useNavigate();
  const { locationOptions } = useStockPickers();

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [selected, setSelected] = useState(() => new Set());
  const [pdfPo, setPdfPo] = useState(null);
  const [modal, setModal] = useState(null); // { kind: "form"|"receive"|"receipts"|"pay", po?, initialLines? }
  const [bulkOpen, setBulkOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const bulkRef = useRef(null);

  // Low Stock → "Order these": open a new PO with those lines, then drop the state so a refresh doesn't reopen it
  const newPoLines = Array.isArray(location.state?.newPoLines) && location.state.newPoLines.length ? location.state.newPoLines : null;
  const [seenPoLines, setSeenPoLines] = useState(null);
  if (newPoLines && newPoLines !== seenPoLines) {
    setSeenPoLines(newPoLines);
    setModal({ kind: "form", po: null, initialLines: newPoLines });
  }
  useEffect(() => {
    if (newPoLines) navigate(location.pathname, { replace: true, state: null });
  }, [newPoLines, navigate, location.pathname]);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.status, filters.location, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    status: filters.status || undefined,
    location: filters.location || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.status, filters.location, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.purchaseOrders(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load purchase orders"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const close = useCallback(() => setModal(null), []);
  const closeAndReload = useCallback(() => { setModal(null); reload(); }, [reload]);

  // ── row actions ──
  const openDetail = useCallback(async (kind, po) => {
    try { setModal({ kind, po: await inventoryApi.getPurchaseOrder(po._id) }); }
    catch (err) { toast.error(apiError(err, "Could not load the purchase order")); }
  }, []);

  const markSent = useCallback(async (po) => {
    try {
      await inventoryApi.updatePurchaseOrder(po._id, { status: "sent" });
      toast.success(`${po.poNumber} marked as sent`);
      reload();
    } catch (err) { toast.error(apiError(err, "Could not update the purchase order")); }
  }, [reload]);

  const cancelOne = useCallback(async (po) => {
    const partial = po.status === "partially_received";
    if (!(await confirm({
      title: "Cancel purchase order",
      message: partial
        ? `Cancel ${po.poNumber}? The goods already received are reversed out of stock first.`
        : `Cancel ${po.poNumber}? This cannot be undone.`,
      confirmText: "Cancel order",
      isDangerous: true,
    }))) return;
    try {
      await inventoryApi.cancelPurchaseOrder(po._id);
      toast.success("Purchase order cancelled");
      reload();
    } catch (err) { toast.error(apiError(err, "Could not cancel the purchase order")); }
  }, [confirm, reload]);

  const bulkCancel = async () => {
    setBulkOpen(false);
    const ids = rows.filter((r) => selected.has(r._id) && EDITABLE.includes(r.status)).map((r) => r._id);
    if (!ids.length) { toast.info("Only draft or sent orders can be cancelled together"); return; }
    if (!(await confirm({ title: "Cancel purchase orders", message: `Cancel ${ids.length} purchase order(s)?`, confirmText: "Cancel orders", isDangerous: true }))) return;
    setWorking(true);
    const results = await Promise.allSettled(ids.map((id) => inventoryApi.cancelPurchaseOrder(id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (ids.length - failed) toast.success(`${ids.length - failed} purchase order(s) cancelled`);
    if (failed) toast.error(`${failed} purchase order(s) could not be cancelled`);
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
  const renderRow = useCallback((po) => {
    const s = STATUS[po.status] || { label: po.status, tone: "slate" };
    const received = receivedValue(po);
    const owed = Math.max(0, r2(received - Number(po.paidAmount || 0)));
    return (
      <>
        <td className={`${cell} truncate font-bold text-slate-900`}>{po.poNumber}</td>
        <td className={`${cell} truncate normal-case`} title={[po.supplier?.name, po.supplier?.phone, po.notes].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{po.supplier?.name || "-"}</span>
          {po.notes && <span className="ml-1.5 font-normal text-slate-500">· {po.notes}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{po.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`} title={po.expectedDate ? `Expected ${fmtDateShort(po.expectedDate)}` : undefined}>
          {fmtDateShort(po.orderDate)}
          {po.expectedDate && EDITABLE.includes(po.status) && <span className="ml-1.5 text-slate-500">· due {fmtDateShort(po.expectedDate)}</span>}
        </td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{fmtAmt(po.totalAmount)}</td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{received ? fmtAmt(received) : <span className="text-slate-400">-</span>}</td>
        <td className={`${cell} text-right tabular-nums ${owed > 0 ? "font-semibold text-slate-900" : "text-slate-400"}`} title={`Paid ${fmtAmt(po.paidAmount)}`}>{owed > 0 ? fmtAmt(owed) : "-"}</td>
        <td className={cellLast}><Pill tone={s.tone}>{s.label}</Pill></td>
      </>
    );
  }, []);

  const renderActions = useCallback((po) => {
    const hasReceipts = (po.receipts || []).length > 0 || ["partially_received", "received"].includes(po.status);
    return (
      <div className="flex items-center justify-end gap-0.5">
        <button type="button" title="Print / send PO" onClick={() => setPdfPo(po)} className={actionBtn}><FaPrint size={11} /></button>
        {RECEIVABLE.includes(po.status) && <button type="button" title="Receive goods" onClick={() => openDetail("receive", po)} className={actionBtnOk}><FaCheck size={12} /></button>}
        {po.status === "draft" && <button type="button" title="Mark as sent" onClick={() => markSent(po)} className={actionBtn}><FaPaperPlane size={11} /></button>}
        {EDITABLE.includes(po.status) && <button type="button" title="Edit" onClick={() => setModal({ kind: "form", po })} className={actionBtn}><FaEdit size={12} /></button>}
        {hasReceipts && <button type="button" title="Receipts" onClick={() => openDetail("receipts", po)} className={actionBtn}><FaHistory size={12} /></button>}
        {hasReceipts && <button type="button" title="Pay supplier" onClick={() => setModal({ kind: "pay", po })} className={actionBtn}><FaMoneyBillWave size={12} /></button>}
        {CANCELLABLE.includes(po.status) && <button type="button" title="Cancel order" onClick={() => cancelOne(po)} className={actionBtnDanger}><FaBan size={11} /></button>}
      </div>
    );
  }, [openDetail, markSent, cancelOne]);

  const renderExpanded = useCallback((po) => (
    <div className="max-w-4xl space-y-1 normal-case">
      <table className="w-full table-fixed border border-slate-200 bg-white text-[11px]">
        <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
          <tr>
            <th className="px-2 py-1 text-left">Product</th>
            <th className="w-24 px-2 py-1 text-right">Ordered</th>
            <th className="w-20 px-2 py-1 text-right">Received</th>
            <th className="w-20 px-2 py-1 text-right">Pending</th>
            <th className="w-24 px-2 py-1 text-right">Unit cost</th>
            <th className="w-28 px-2 py-1 text-right">Line total</th>
          </tr>
        </thead>
        <tbody>
          {(po.lines || []).map((l) => (
            <tr key={l._id} className="border-t border-slate-100">
              <td className="truncate px-2 py-1"><span className="font-semibold text-slate-900">{l.product?.name || "-"}</span>{l.product?.sku && <span className="ml-1.5 text-slate-500">· {l.product.sku}</span>}</td>
              <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qtyOrdered)} <span className="text-slate-500">{l.product?.unitOfMeasure}</span></td>
              <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qtyReceived)}</td>
              <td className="px-2 py-1 text-right tabular-nums">{fmtQty(Math.max(0, Number(l.qtyOrdered) - Number(l.qtyReceived)))}</td>
              <td className="px-2 py-1 text-right tabular-nums">{fmtAmt(l.unitCost)}</td>
              <td className="px-2 py-1 text-right font-semibold tabular-nums">{fmtAmt(l.totalCost ?? Number(l.qtyOrdered) * Number(l.unitCost))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-500">
        Created by {personName(po.createdBy)} on {fmtDateShort(po.createdAt)}
        {po.receivedAt && <> · fully received {fmtDateShort(po.receivedAt)}</>}
        {Number(po.paidAmount) > 0 && <> · paid KES {fmtAmt(po.paidAmount)}</>}
      </p>
    </div>
  ), []);

  const hasFilters = Object.values(filters).some(Boolean);
  const selCount = selected.size;

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Orders" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Value" value={`KES ${fmtAmt(summary.value)}`} title="Order value in this filter, cancelled orders left out" />}
        {summary && <ListToolbar.Stat label="Open" value={summary.open} title="Draft or sent, nothing received yet" />}
        {summary && <ListToolbar.Stat label="Part received" value={summary.partial} />}
        {summary && <ListToolbar.Stat label="Owed" value={`KES ${fmtAmt(summary.owed)}`} tone={summary.owed > 0 ? "warn" : "neutral"} title="Goods received less payments made, for the orders in this filter" />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[160px]" placeholder="PO no, supplier…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" searchable clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button ref={bulkRef} onClick={() => setBulkOpen((o) => !o)} icon={FaChevronDown} variant="outline" disabled={!selCount || working}>Actions</ListToolbar.Button>
        <ListToolbar.Menu open={bulkOpen} onClose={() => setBulkOpen(false)} anchorRef={bulkRef}>
          <ListToolbar.MenuItem icon={FaBan} className="text-red-700" onClick={bulkCancel}>Cancel</ListToolbar.MenuItem>
        </ListToolbar.Menu>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ kind: "form", po: null })} icon={FaPlus}>New PO</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="1040px"
          actionsWidth="164px"
          empty={hasFilters ? "No purchase orders match these filters." : "No purchase orders yet. Click New PO to order stock from a supplier."}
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
          label="orders"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
          leftExtra={selCount ? <ListToolbar.Stat label="Selected" value={selCount} /> : null}
        />
      </div>

      {modal?.kind === "form" && <PoFormModal editing={modal.po} initialLines={modal.initialLines} onClose={close} onSaved={closeAndReload} />}
      {modal?.kind === "receive" && <ReceiveGoodsModal po={modal.po} onClose={close} onSaved={closeAndReload} />}
      {modal?.kind === "receipts" && <ReceiptsModal po={modal.po} onClose={close} onChanged={reload} />}
      {modal?.kind === "pay" && <PaySupplierModal po={modal.po} onClose={close} onChanged={reload} />}
      <PdfPreviewModal
        open={!!pdfPo}
        path={pdfPo ? `/inventory/purchase-orders/${pdfPo._id}/pdf` : ""}
        title="Purchase Order"
        subtitle={pdfPo ? [pdfPo.poNumber, pdfPo.supplier?.name].filter(Boolean).join(" · ") : ""}
        fallbackFilename={pdfPo ? `Purchase Order ${pdfPo.poNumber}.pdf` : "Purchase Order.pdf"}
        errorMessage="Could not load the purchase order PDF"
        onClose={() => setPdfPo(null)}
      />
    </InventoryShell>
  );
};

export default InvPurchaseOrders;
