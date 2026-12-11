import React, { useState } from "react";
import { toast } from "react-toastify";
import { FaBan, FaCheck, FaMoneyBillWave, FaPlus } from "react-icons/fa";
import Modal from "../../components/common/Modal";
import CurrencyInput from "../../components/common/CurrencyInput";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { COLLECTION_STATUS_BADGE, COLLECTION_STATUS_LABEL, commissionOutstanding } from "./SaleProjectShared";
import { PanelSectionHeader } from "./SaleDealPanelShared";

// Deposit-only deals: the buyer pays a deposit to a programme (e.g. Boma Yangu), never to the company. The
// company confirms the deposit here; once the confirmed total reaches the deposit, the agency commission is
// earned (owed by the programme) and the deal closes itself. Shared by the Deals panel and Agency Commissions.

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function CollectionStatusChip({ status }) {
  if (!status || status === "none") return null;
  return (
    <span className={`inline-block whitespace-nowrap border px-1.5 py-0.5 text-[9px] font-black uppercase ${COLLECTION_STATUS_BADGE[status] || "border-slate-200 bg-slate-50 text-slate-600"}`}>
      {COLLECTION_STATUS_LABEL[status] || status}
    </span>
  );
}

// In-page "why?" dialog — a required reason before a destructive action (no window.prompt).
// `dateLabel` adds a date (default today, never in the future), passed as onConfirm's second argument
export function ReasonModal({ title, message, confirmText = "Confirm", placeholder = "Reason", saving, onClose, onConfirm, dateLabel = "" }) {
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(todayISO());
  const submit = () => {
    if (!reason.trim()) return toast.warning("A reason is required");
    if (dateLabel && !date) return toast.warning(`Enter the ${dateLabel.toLowerCase()}`);
    onConfirm(reason.trim(), dateLabel ? date : undefined);
  };
  return (
    <Modal
      title={title}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Back</button>
          <button type="button" onClick={submit} disabled={saving} className="bg-rose-700 px-4 py-1.5 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-60">
            {saving ? "Saving…" : confirmText}
          </button>
        </>
      }
    >
      {message && <div className="mb-3 text-xs text-slate-600">{message}</div>}
      {dateLabel && (
        <div className="mb-2">
          <label className={labelClass}>{dateLabel}<Required /></label>
          <input type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>
      )}
      <label className={labelClass}>Reason<Required /></label>
      <textarea
        rows={3}
        autoFocus
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={placeholder}
        className="w-full border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
      />
    </Modal>
  );
}

export function ConfirmDepositModal({ deal, remaining, onClose, onSaved }) {
  const [form, setForm] = useState({ amount: remaining > 0 ? String(remaining) : "", date: todayISO(), reference: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));

  const submit = async () => {
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.warning("Enter an amount greater than 0");
    if (amount > remaining + 0.001) return toast.warning(`Only ${fmtKES(remaining)} of the deposit is left to confirm`);
    if (!form.date) return toast.warning("Enter the date the programme received it");
    if (form.date > todayISO()) return toast.warning("The date cannot be in the future");
    setSaving(true);
    try {
      const updated = await saleApi.confirmDealDeposit(deal._id, { amount, date: form.date, reference: form.reference.trim(), notes: form.notes.trim() });
      await onSaved(updated);
      toast.success(updated?.depositCompletedAt ? "Deposit complete — commission earned and deal closed" : "Deposit confirmed");
      onClose();
    } catch (err) {
      toast.error(errMsg(err, "Failed to confirm deposit"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Confirm Deposit — ${deal.dealNumber}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Confirm Deposit"}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-px border border-slate-200 bg-slate-200 text-center">
        <div className="bg-slate-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">Deposit</div>
          <div className="text-sm font-black text-slate-800">{fmtKES(deal.depositAmount)}</div>
        </div>
        <div className="bg-slate-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">Left to confirm</div>
          <div className="text-sm font-black text-slate-800">{fmtKES(remaining)}</div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Amount<Required /></label>
          <CurrencyInput value={form.amount} onChange={set("amount")} inputClassName={`${inputClass} pl-10 text-right tabular-nums`} />
        </div>
        <div>
          <label className={labelClass}>Date received<Required /></label>
          <input type="date" max={todayISO()} value={form.date} onChange={set("date")} className={inputClass} />
        </div>
        <div className="col-span-2">
          <label className={labelClass}>Programme receipt reference</label>
          <input value={form.reference} onChange={set("reference")} className={inputClass} placeholder="Receipt / confirmation no. from the programme" />
        </div>
        <div className="col-span-2">
          <label className={labelClass}>Notes</label>
          <input value={form.notes} onChange={set("notes")} className={inputClass} />
        </div>
      </div>
    </Modal>
  );
}

// The Deposit section of the deal detail panel — replaces payments/schedule for a deposit-only deal.
// `ownerComm`: the deal's agency commission (or null); `onChanged`: refresh everything the deal touches.
export function DepositPanel({ deal, ownerComm, onChanged }) {
  const [confirming, setConfirming] = useState(false);
  const [voidingId, setVoidingId] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [voidSaving, setVoidSaving] = useState(false);

  const depositAmount = Number(deal.depositAmount || 0);
  const confirmed = Number(deal.totalPaid || 0);
  const remaining = Math.max(0, round2(deal.balance ?? depositAmount - confirmed));
  const pct = depositAmount > 0 ? Math.min(100, Math.round((confirmed / depositAmount) * 100)) : 0;
  const confirmations = deal.depositConfirmations ?? [];
  const programmePaid = Number(ownerComm?.receivedAmount || 0) > 0;
  const canConfirm = deal.status === "active" && !deal.depositCompletedAt && remaining > 0;

  const startVoid = (id) => { setVoidingId(id); setVoidReason(""); };
  const submitVoid = async () => {
    if (!voidReason.trim()) return toast.warning("A reason is required");
    setVoidSaving(true);
    try {
      await saleApi.voidDealDepositConfirmation(deal._id, voidingId, { reason: voidReason.trim() });
      await onChanged();
      setVoidingId("");
      toast.success("Confirmation voided");
    } catch (err) {
      toast.error(errMsg(err, "Failed to void confirmation"));
    } finally {
      setVoidSaving(false);
    }
  };

  return (
    <>
      <PanelSectionHeader icon={FaMoneyBillWave} label={`Deposit · ${deal.depositPct ?? "—"}%`}>
        {canConfirm && (
          <button type="button" onClick={() => setConfirming(true)} className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100">
            <FaPlus size={8} /> Confirm deposit
          </button>
        )}
      </PanelSectionHeader>
      <div className="px-4 py-2 text-xs">
        <div className="mb-1 flex justify-between text-[10px] text-slate-500">
          <span><span className="font-black text-slate-800">{fmtKES(confirmed)}</span> of {fmtKES(depositAmount)} confirmed</span>
          <span className="font-bold tabular-nums">{pct}%</span>
        </div>
        <div className="h-1.5 w-full bg-slate-100"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} /></div>
        {deal.depositCompletedAt && (
          <div className="mt-1 text-[10px] text-emerald-700"><FaCheck className="mr-0.5 inline" size={8} />Complete {fmtDate(deal.depositCompletedAt)}</div>
        )}
        {deal.programmeReference && (
          <div className="mt-1 text-[10px] text-slate-500">Programme allocation no.: <span className="font-mono font-bold text-slate-700">{deal.programmeReference}</span></div>
        )}
        {ownerComm && (
          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5 text-[10px]">
            <span className="text-slate-500">Agency commission <span className="font-bold text-slate-700">{fmtKES(ownerComm.receivableAmount ?? ownerComm.commissionAmount)}</span></span>
            <span className="inline-flex items-center gap-1">
              <CollectionStatusChip status={ownerComm.collectionStatus} />
              {["earned", "partly_paid"].includes(ownerComm.collectionStatus) && (
                <span className="font-bold text-rose-700">{fmtKES(commissionOutstanding(ownerComm))} due</span>
              )}
            </span>
          </div>
        )}
      </div>

      {confirmations.length === 0 ? (
        <div className="px-4 pb-3 text-[11px] text-slate-400">No deposit confirmed yet.</div>
      ) : (
        <div className="divide-y divide-slate-50 border-t border-slate-100">
          {confirmations.map((c) => (
            <div key={c._id} className="px-4 py-1.5">
              <div className="flex items-center gap-2">
                <div className={`min-w-0 flex-1 ${c.voided ? "text-slate-400 line-through" : ""}`}>
                  <div className="text-[10px]">
                    <span className="font-semibold">{fmtDate(c.date)}</span>
                    {c.reference && <span className="ml-1.5 font-mono">· {c.reference}</span>}
                  </div>
                  {c.notes && <div className="truncate text-[10px] text-slate-400">{c.notes}</div>}
                </div>
                <span className={`text-xs font-black tabular-nums ${c.voided ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtKES(c.amount)}</span>
                {!c.voided && !programmePaid && voidingId !== c._id && (
                  <button type="button" onClick={() => startVoid(c._id)} title="Void this confirmation" className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800">
                    <FaBan size={10} />
                  </button>
                )}
              </div>
              {c.voided && (
                <div className="text-[10px] text-rose-600">Voided{c.voidedAt ? ` ${fmtDate(c.voidedAt)}` : ""}{c.voidReason ? ` — ${c.voidReason}` : ""}</div>
              )}
              {voidingId === c._id && (
                <div className="mt-1 border border-rose-200 bg-rose-50 p-2">
                  <div className="mb-1 text-[10px] text-rose-800">
                    Void this confirmation?{deal.depositCompletedAt ? " The deposit will no longer be complete: the commission is un-earned and the deal reopens." : ""}
                  </div>
                  <input autoFocus value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Reason (required)" className={`${inputClass} text-xs`} />
                  <div className="mt-1.5 flex justify-end gap-1.5">
                    <button type="button" onClick={() => setVoidingId("")} className="border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50">Keep</button>
                    <button type="button" onClick={submitVoid} disabled={voidSaving} className="bg-rose-700 px-2 py-0.5 text-[10px] font-black text-white hover:bg-rose-800 disabled:opacity-60">
                      {voidSaving ? "Voiding…" : "Void"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {programmePaid && confirmations.some((c) => !c.voided) && (
        <div className="px-4 pb-2 text-[10px] text-slate-400">The programme has paid the commission, so confirmations can no longer be voided.</div>
      )}

      {confirming && (
        <ConfirmDepositModal deal={deal} remaining={remaining} onClose={() => setConfirming(false)} onSaved={onChanged} />
      )}
    </>
  );
}
