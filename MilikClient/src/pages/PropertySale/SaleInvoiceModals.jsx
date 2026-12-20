// Shared by the Invoices page and the Deal panel: raise a buyer invoice (whole sale or one instalment),
// void a wrong one, and the payment-status badge. Status is worked out by the server from real payments.
import React, { useMemo, useState } from "react";
import { toast } from "react-toastify";
import Modal from "../../components/common/Modal";
import AppSelect from "../../components/common/AppSelect";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { INVOICE_STATUS } from "./saleInvoiceStatus";

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-8 w-full border border-slate-300 px-2.5 text-sm outline-none focus:border-[#0B3B2E]";
const btnCancel = "h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const btnSave = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60";
const btnDanger = "inline-flex h-8 items-center gap-1.5 bg-red-600 px-4 text-xs font-black text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60";


export const InvoiceStatusBadge = ({ invoice }) => {
  const s = INVOICE_STATUS[invoice.paymentStatus] || INVOICE_STATUS.unpaid;
  const title = invoice.paymentStatus === "void"
    ? `Voided: ${invoice.voidReason || "—"}`
    : `Paid ${fmtKES(invoice.paidAmount || 0)} · owing ${fmtKES(invoice.balance ?? invoice.totalAmount)}`;
  return <span title={title} className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${s.cls}`}>{s.label}</span>;
};


/**
 * schedule: the sale's payment-schedule items; invoices: its live invoices (to leave out instalments that
 * already have one and to tell whether a whole-sale invoice exists).
 */
export function NewInvoiceModal({ deal, schedule = [], invoices = [], onClose, onCreated }) {
  const invoicedItems = useMemo(() => new Set(invoices
    .filter((i) => i.kind === "instalment" && i.status !== "void")
    .map((i) => String(i.scheduleItem?._id || i.scheduleItem))), [invoices]);
  const wholeExists = invoices.some((i) => i.kind !== "instalment" && i.status !== "void");
  const openItems = useMemo(() => schedule
    .filter((s) => !["paid", "waived"].includes(s.status) && !invoicedItems.has(String(s._id)))
    .map((s) => ({
      value: s._id,
      label: `#${s.installmentNumber} · due ${fmtDate(s.dueDate)} · ${fmtKES(s.expectedAmount)}${Number(s.amountPaid) > 0 ? ` (paid ${fmtKES(s.amountPaid)})` : ""}`,
    })), [schedule, invoicedItems]);

  const [kind, setKind] = useState(wholeExists && openItems.length ? "instalment" : "full");
  const [item, setItem] = useState(openItems[0]?.value || "");
  const [issueDate, setIssueDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (kind === "instalment" && !item) return toast.warning("Choose the instalment to invoice");
    setSaving(true);
    try {
      const invoice = await saleApi.createInvoice({
        deal: deal._id, issueDate,
        ...(kind === "instalment" ? { scheduleItem: item } : dueDate ? { dueDate } : {}),
      });
      toast.success(`Invoice ${invoice.invoiceNumber} raised`);
      onCreated(invoice);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to raise invoice");
      setSaving(false);
    }
  };

  const choice = (value, title, body, disabled) => (
    <button type="button" disabled={disabled} onClick={() => setKind(value)}
      className={`flex w-full items-start gap-2 border px-3 py-1.5 text-left disabled:opacity-50 ${kind === value ? "border-[#0B3B2E] bg-[#EDF5F1]" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
      <span className={`mt-0.5 inline-block h-3 w-3 shrink-0 rounded-full border ${kind === value ? "border-[#0B3B2E] bg-[#0B3B2E]" : "border-slate-300"}`} />
      <span className="min-w-0">
        <span className="block text-[12px] font-bold text-slate-800">{title}</span>
        <span className="block text-[10px] leading-4 text-slate-500">{body}</span>
      </span>
    </button>
  );

  return (
    <Modal title={`New Invoice — ${deal.dealNumber}`} size="sm" onClose={onClose}
      footer={<>
        <button type="button" onClick={onClose} className={btnCancel}>Cancel</button>
        <button type="button" onClick={submit} disabled={saving} className={btnSave}>{saving ? "Raising…" : "Raise & Print"}</button>
      </>}
    >
      <div className="space-y-1.5">
        {choice("full", "Whole sale", wholeExists ? "This sale already has a live whole-sale invoice. Void it first to issue a new one." : "Price plus every extra charge, as they stand today.", wholeExists)}
        {choice("instalment", "One instalment", openItems.length ? "Bills one unpaid instalment at its own due date." : "No unpaid instalment without an invoice.", !openItems.length)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {kind === "instalment" ? (
          <div className="col-span-2">
            <label className={labelClass}>Instalment</label>
            <AppSelect value={item} onChange={(v) => setItem(v || "")} options={openItems} placeholder="Choose…" />
          </div>
        ) : null}
        <div>
          <label className={labelClass}>Issue date</label>
          <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={inputClass} />
        </div>
        {kind === "full" && (
          <div>
            <label className={labelClass}>Due date</label>
            <input type="date" value={dueDate} min={issueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
            <p className="mt-0.5 text-[10px] text-slate-400">Blank = company's payment days</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function VoidInvoiceModal({ invoice, onClose, onSaved }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return toast.warning("Give a reason for voiding this invoice");
    setSaving(true);
    try {
      await saleApi.voidInvoice(invoice._id, reason.trim());
      toast.success(`Invoice ${invoice.invoiceNumber} voided`);
      onSaved();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to void invoice");
      setSaving(false);
    }
  };
  return (
    <Modal title={`Void Invoice — ${invoice.invoiceNumber}`} size="sm" onClose={onClose}
      footer={<>
        <button type="button" onClick={onClose} className={btnCancel}>Cancel</button>
        <button type="button" onClick={submit} disabled={saving} className={btnDanger}>{saving ? "Voiding…" : "Void Invoice"}</button>
      </>}
    >
      <p className="mb-2 text-xs text-slate-600">
        The invoice stays on file marked Void, and a new one can be issued in its place. Payments are not affected.
      </p>
      <label className={labelClass}>Reason</label>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} autoFocus className="w-full border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-[#0B3B2E]" />
    </Modal>
  );
}
