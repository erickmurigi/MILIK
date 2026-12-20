import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { FaBan, FaCheck, FaEdit, FaEllipsisV, FaHandshake, FaPlus, FaPrint, FaRedoAlt, FaTimes, FaTrash, FaUnlockAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import CurrencyInput from "../../components/common/CurrencyInput";
import { useConfirm } from "../../context/ConfirmContext";
import useDebounce from "../../hooks/useDebounce";
import { useTerms, prefixedTerm } from "../../hooks/useTerm";
import { useTabState, useArrivalFilters } from "../../hooks/useTabState";
import { useLocation } from "react-router-dom";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import { printLegalDocument } from "../../utils/legalDocKit";
import { OFFER_LETTER_DEFAULTS, fillOfferLetterPlaceholders, splitOnChargesTable } from "../../utils/saleOfferLetterTemplate";
import { exportAfterFetch, fetchAllPages, money, printAfterFetch, shortDate } from "./salePrint";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import DealFormModal from "./SaleDealFormModal";
import { blankScheduleGeneratorFields } from "./SaleScheduleGenerator";
import ChargesEditor from "./ChargesEditor";
import { useBulkAction, usePruneSelection } from "./useBulkAction";
import useApprovalGuard from "../../hooks/useApprovalGuard";

// Local override, not the shared utils/formStyles.js — that file's labelClass/inputClass predate the
// bold-value-matches-label-weight convention now standard across PropertySale forms (see
// SaleActivityFormModal.jsx / AppSelect.jsx's label and selected-value weight).
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const textareaClass = "w-full border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

const STATUS_BADGE = {
  pending: "bg-amber-100 text-amber-700 border-amber-200",
  negotiating: "bg-violet-100 text-violet-700 border-violet-200",
  accepted: "bg-emerald-100 text-emerald-700 border-emerald-200",
  rejected: "bg-rose-100 text-rose-700 border-rose-200",
  expired: "bg-slate-100 text-slate-500 border-slate-200",
  withdrawn: "bg-slate-100 text-slate-500 border-slate-200",
};

const EMPTY_FORM = { listing: "", buyer: "", agent: "", offerAmount: "", additionalCharges: [], validityDate: "", notes: "" };
const EMPTY_STATUS = { status: "", counterOfferAmount: "", negotiationNotes: "", reservationAmount: "", reservationExpiryDate: "", reservationPaymentStatus: "pending", specialConditions: "" };
const LIMIT = 50;

const OFFER_STATUS_FILTER_OPTIONS = [
  { value: "pending,negotiating", label: "Open (awaiting a decision)" },
  ...["pending", "negotiating", "accepted", "rejected", "expired", "withdrawn"].map((s) => ({
    value: s,
    label: s === "negotiating" ? "Counter Active" : s.charAt(0).toUpperCase() + s.slice(1),
  })),
];
const offerStatusUpdateOptions = (T) => [
  { value: "negotiating", label: `Send Counter ${T.saleOffer}` },
  { value: "accepted",    label: `Accept ${T.saleOffer} / Counter` },
  { value: "rejected",    label: "Reject" },
  { value: "expired",     label: "Mark as Expired" },
  { value: "withdrawn",   label: `Withdrawn by ${T.saleBuyer}` },
];

const offerTableCols = (T) => [
  { label: `${T.saleOffer} No.`, width: "9%" },
  { label: "Property", width: "17%" },
  { label: T.saleBuyer, width: "14%" },
  { label: T.saleAgent, width: "12%" },
  { label: `${T.saleOffer} Amount`, align: "right", width: "12%" },
  { label: "Counter / Final", align: "right", width: "12%" },
  { label: "Validity", width: "9%" },
  { label: "Status", width: "9%" },
];

// A validity date in the past is a visual nudge only — same pattern as Leads' overdue follow-up date.
// It never auto-expires the offer (that stays a deliberate, manual status change): a validity date in
// real estate is often soft, and auto-releasing the listing back to "available" behind an agent's back
// mid-negotiation would be worse than a stale date sitting unnoticed.
const isOfferOverdue = (validityDate, status) => validityDate && !["accepted", "rejected", "expired", "withdrawn"].includes(status) && new Date(validityDate) < new Date();

// Whole days until a reservation's expiry date (negative once it has passed), counted on calendar dates.
const daysUntil = (date) => {
  const d = String(date).slice(0, 10);
  const today = new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd, local
  return Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);
};
const expiryTag = (date) => {
  const n = daysUntil(date);
  if (n < 0) return { text: "Expiry passed", cls: "border-rose-200 bg-rose-50 text-rose-700" };
  if (n === 0) return { text: "Expires today", cls: "border-rose-200 bg-rose-50 text-rose-700" };
  return { text: `Expires in ${n} d`, cls: n <= 3 ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-slate-50 text-slate-500" };
};

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
const offerRowClassName = (o) => {
  const isCounterActive = o.status === "negotiating" && !!o.counterOfferAmount;
  return isCounterActive ? "!bg-[#F1F6F3]" : "";
};

// Built once per terminology (memoized in the page) so MilikTable's React.memo still holds.
// Every cell is single-line — the vs-asking / vs-offer deltas and the counter/final badge (already
// redundant with the Status column's own "Counter Active" / "Accepted" badge) moved to renderExpanded.
const offerRowRenderer = (T) => (o) => {
  const hasCounter = !!o.counterOfferAmount;
  const isCounterActive = o.status === "negotiating" && hasCounter;
  const isAccepted = o.status === "accepted";
  const overdue = isOfferOverdue(o.validityDate, o.status);
  return (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 font-black text-slate-900">{o.offerNumber}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700">{o.listing?.title || o.listing?.listingNumber || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700">{o.buyer?.fullName || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-500">{o.agent?.fullName || <span className="italic text-slate-300">—</span>}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-black tabular-nums text-slate-900">{fmtKES(o.offerAmount)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-black tabular-nums">
        {hasCounter
          ? <span className={isAccepted ? "text-emerald-700" : "text-violet-700"}>{fmtKES(o.counterOfferAmount)}</span>
          : isAccepted
            ? <span className="text-emerald-700">{fmtKES(o.offerAmount)}</span>
            : <span className="font-normal text-slate-300">—</span>}
      </td>
      <td className={`px-3 py-1.5 border-r border-gray-100 ${overdue ? "font-semibold text-rose-600" : "text-slate-500"}`}>
        {o.validityDate ? <>{new Date(o.validityDate).toLocaleDateString("en-KE")}{overdue ? " !" : ""}</> : "—"}
      </td>
      <td className="px-3 py-1.5">
        <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${STATUS_BADGE[o.status] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
          {isCounterActive ? "Counter Active" : o.status}
        </span>
        {isAccepted && o.reservationAmount > 0 && (
          <span
            className={`ml-1 border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
              o.reservationReleaseStatus === "held" ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-slate-100 text-slate-500"
            }`}
            title={o.reservationExpiryDate ? `Reserved until ${new Date(o.reservationExpiryDate).toLocaleDateString("en-KE")}` : "Reservation held"}
          >
            {o.reservationReleaseStatus === "held"
              ? `Reserved ${fmtKES(o.reservationAmount)}${o.reservationPaymentStatus === "paid" ? " ✓ Paid" : " · Pending"}`
              : o.reservationReleaseStatus}
          </span>
        )}
        {isAccepted && o.reservationExpiryDate && (() => {
          const t = expiryTag(o.reservationExpiryDate);
          return <span className={`ml-1 border px-1.5 py-0.5 text-[9px] font-bold uppercase ${t.cls}`} title={`Reserved until ${new Date(o.reservationExpiryDate).toLocaleDateString("en-KE")}`}>{t.text}</span>;
        })()}
        {o.status === "expired" && o.reservationAmount > 0 && o.reservationReleaseStatus === "held" && (
          <span className="ml-1 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-700"
            title={`${o.expiredAutomaticallyAt ? "Expired automatically. " : ""}Use Release or Forfeit to settle the ${fmtKES(o.reservationAmount)} fee`}>
            Fee held · decide
          </span>
        )}
        {o.cancellationRequest?.decision === "pending" && (
          <span className="ml-1 border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-rose-700" title={o.cancellationRequest.reason}>Cancellation pending</span>
        )}
      </td>
    </>
  );
};

// Secondary detail for the row above: the vs-asking / vs-offer % deltas, shown only when there's
// something to say (an asking price to compare against, or a counter on the table).
const offerExpandedRenderer = (T) => (o) => {
  const hasCounter = !!o.counterOfferAmount;
  const isAccepted = o.status === "accepted";
  const askingDelta = o.listing?.askingPrice > 0 ? Math.round(((o.offerAmount - o.listing.askingPrice) / o.listing.askingPrice) * 100) : null;
  const counterDelta = hasCounter ? Math.round(((o.counterOfferAmount - o.offerAmount) / o.offerAmount) * 100) : null;
  if (askingDelta === null && counterDelta === null) {
    return <div className="text-[10px] text-slate-400">No asking price or counter {T.saleOffer.toLowerCase()} to compare against.</div>;
  }
  return (
    <div className="flex flex-wrap gap-4 text-[11px]">
      {askingDelta !== null && (
        <div>
          <span className="text-slate-400">{T.saleOffer} vs asking price: </span>
          <span className={`font-bold ${askingDelta < 0 ? "text-rose-600" : askingDelta > 0 ? "text-emerald-600" : "text-slate-600"}`}>
            {askingDelta >= 0 ? "+" : ""}{askingDelta}%
          </span>
        </div>
      )}
      {counterDelta !== null && (
        <div>
          <span className="text-slate-400">Counter vs {T.saleBuyer.toLowerCase()}'s {T.saleOffer.toLowerCase()}: </span>
          <span className={`font-bold ${counterDelta > 0 ? "text-rose-600" : "text-emerald-600"}`}>{counterDelta >= 0 ? "+" : ""}{counterDelta}%</span>
          {isAccepted && <span className="ml-2 border border-emerald-300 bg-emerald-100 px-1.5 py-0 text-[9px] font-black uppercase tracking-wider text-emerald-700">final</span>}
        </div>
      )}
    </div>
  );
};

// Modals below own their form state so keystrokes never re-render the page or its table.
// Submit handlers stay in the page (they own the shared `saving`/`converting` in-flight guards).

function CreateOfferModal({ saving, listingFormOptions, buyerFormOptions, activeAgentOptions, chargeTypeOptions, onClose, onSubmit }) {
  const T = useTerms("saleOffer", "saleListing", "saleBuyer", "saleAgent");
  const [form, setForm] = useState(EMPTY_FORM);
  const selectedListing = listingFormOptions.find((o) => o.value === form.listing);
  // Prefer the offer amount being typed over the listing's standard price, once there's one to prefer —
  // a "% of price" charge should track what's actually being offered, not always the sticker price.
  const calcContext = { price: Number(form.offerAmount) || selectedListing?.askingPrice || null, size: selectedListing?.size, monthlyServiceCharge: selectedListing?.monthlyServiceCharge };
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(form); }} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-lg flex-col bg-white shadow-2xl sm:border sm:border-slate-200 max-h-[92dvh] rounded-t-2xl sm:rounded-none">
        <div className="flex-shrink-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white rounded-t-2xl sm:rounded-none">
          <div>
            <div className="text-sm font-extrabold uppercase tracking-wide">Record New {T.saleOffer}</div>
            <div className="text-xs font-semibold text-white/70">Formal purchase {T.saleOffer.toLowerCase()} against the {T.saleListing.toLowerCase()}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
        </div>
        <div className="grid gap-4 overflow-y-auto p-5 md:grid-cols-2">
          <div className="md:col-span-2">
            <AppSelect label={T.saleListing} required value={form.listing} onChange={(v) => setForm((f) => {
              // A new offer starts with the agent of the chosen item (its own, or its project's) unless one was already picked
              const suggested = listingFormOptions.find((o) => o.value === v)?.agent;
              const usable = suggested && activeAgentOptions.some((o) => o.value === suggested);
              return { ...f, listing: v ?? "", ...(!f.agent && usable && { agent: suggested }) };
            })} options={listingFormOptions} placeholder={`Select ${T.saleListing.toLowerCase()}`} size="sm" searchable />
          </div>
          <div>
            <AppSelect label={T.saleBuyer} required value={form.buyer} onChange={(v) => setForm((f) => ({ ...f, buyer: v ?? "" }))} options={buyerFormOptions} placeholder={`Select ${T.saleBuyer.toLowerCase()}`} size="sm" searchable />
          </div>
          <div>
            <AppSelect label={prefixedTerm("Sales", T.saleAgent, "saleAgent")} value={form.agent} onChange={(v) => setForm((f) => ({ ...f, agent: v ?? "" }))} options={activeAgentOptions} placeholder="Unassigned" size="sm" searchable clearable />
          </div>
          <div>
            <label className={labelClass}>{T.saleOffer} Amount (KES)<Required /></label>
            <CurrencyInput
              value={form.offerAmount}
              onChange={(e) => setForm((f) => ({ ...f, offerAmount: e.target.value }))}
              inputClassName={inputClass}
              prefix=""
              placeholder="e.g. 5,000,000"
              required
            />
          </div>
          <div className="md:col-span-2">
            <ChargesEditor
              charges={form.additionalCharges}
              onChange={(next) => setForm((f) => ({ ...f, additionalCharges: next }))}
              chargeTypeOptions={chargeTypeOptions}
              calcContext={calcContext}
            />
          </div>
          <div>
            <label className={labelClass}>Validity Date</label>
            <input type="date" value={form.validityDate}
              onChange={(e) => setForm((f) => ({ ...f, validityDate: e.target.value }))}
              className={inputClass} />
          </div>
          <div className="md:col-span-2">
            <label className={labelClass}>Notes</label>
            <textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className={textareaClass} />
          </div>
        </div>
        <div className="flex-shrink-0 flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : `Record ${T.saleOffer}`}
          </button>
        </div>
      </form>
    </div>
  );
}

function OfferStatusModal({ offer, saving, saleSettings, onClose, onSubmit, onApproveDiscount }) {
  const T = useTerms("saleOffer", "saleBuyer", "saleDeal");
  const discountSelfBlock = useApprovalGuard()(offer.createdBy, "offer"); // maker-checker
  const statusUpdateOptions = useMemo(() => offerStatusUpdateOptions(T), [T]);
  const [statusForm, setStatusForm] = useState(() => ({
    ...EMPTY_STATUS,
    counterOfferAmount: offer.counterOfferAmount || "",
    reservationAmount: offer.reservationAmount || "",
    reservationExpiryDate: offer.reservationExpiryDate ? String(offer.reservationExpiryDate).slice(0, 10) : "",
    reservationPaymentStatus: offer.reservationPaymentStatus || "pending",
    specialConditions: offer.specialConditions || "",
  }));
  const [discountReason, setDiscountReason] = useState("");

  // Mirrors offersController.updateOfferStatus's own gate exactly (same floor/threshold math) —
  // a live preview only; the server is what actually enforces this on submit.
  const floorPrice = offer.listing?.approvedPrice ?? offer.listing?.askingPrice ?? 0;
  const effectiveAcceptAmount = Number(statusForm.counterOfferAmount) || offer.counterOfferAmount || offer.offerAmount || 0;
  const discountPct = floorPrice > 0 ? Math.max(0, ((floorPrice - effectiveAcceptAmount) / floorPrice) * 100) : 0;
  const threshold = saleSettings?.maxUnapprovedDiscountPercent ?? 0;
  const needsApproval = statusForm.status === "accepted" && discountPct > 0.005 && discountPct > threshold && !offer.discountApprovedAt;
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(statusForm); }} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col bg-white shadow-2xl sm:border sm:border-slate-200 max-h-[92dvh] rounded-t-2xl sm:rounded-none">
        <div className="flex-shrink-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-800 px-4 py-3 text-white rounded-t-2xl sm:rounded-none">
          <div>
            <div className="text-sm font-extrabold uppercase tracking-wide">Update {T.saleOffer} Status</div>
            <div className="text-xs font-semibold text-white/70">{offer.offerNumber} — {offer.listing?.title || ""}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
        </div>
        <div className="grid gap-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-2">
            <div className="border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">{T.saleBuyer}'s {T.saleOffer}</div>
              <div className="font-black text-slate-900">{fmtKES(offer.offerAmount)}</div>
            </div>
            {offer.counterOfferAmount ? (
              <div className="border border-violet-200 bg-violet-50 px-3 py-2 text-xs">
                <div className="text-[10px] font-black uppercase tracking-wider text-violet-500">Current Counter</div>
                <div className="font-black text-violet-800">{fmtKES(offer.counterOfferAmount)}</div>
              </div>
            ) : (
              <div className="border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">Asking Price</div>
                <div className="font-black text-slate-900">{fmtKES(offer.listing?.askingPrice)}</div>
              </div>
            )}
          </div>

          <div>
            <AppSelect label="New Status *" value={statusForm.status} onChange={(v) => setStatusForm((f) => ({ ...f, status: v ?? "" }))} options={statusUpdateOptions} placeholder="Select status" size="md" />
          </div>

          {statusForm.status === "negotiating" && (
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Counter-{T.saleOffer} Amount (KES) *</label>
              <CurrencyInput
                value={statusForm.counterOfferAmount}
                onChange={(e) => setStatusForm((f) => ({ ...f, counterOfferAmount: e.target.value }))}
                inputClassName="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#0B3B2E] focus:outline-none"
                prefix=""
                placeholder="e.g. 5,500,000"
              />
              {statusForm.counterOfferAmount && offer.offerAmount && (
                <div className={`mt-1 text-[10px] font-bold ${Number(statusForm.counterOfferAmount) > Number(offer.offerAmount) ? "text-rose-500" : "text-emerald-500"}`}>
                  {Number(statusForm.counterOfferAmount) > Number(offer.offerAmount) ? "+" : ""}
                  {Math.round(((Number(statusForm.counterOfferAmount) - Number(offer.offerAmount)) / Number(offer.offerAmount)) * 100)}% vs {T.saleBuyer.toLowerCase()}'s {T.saleOffer.toLowerCase()}
                </div>
              )}
            </div>
          )}

          {statusForm.status === "accepted" && (
            <>
              <div className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-[10px] text-emerald-800">
                <span className="font-black">Accepted price: </span>
                <span className="font-bold">{fmtKES(offer.counterOfferAmount || offer.offerAmount)}</span>
                {offer.counterOfferAmount && <span className="ml-1 opacity-70">(counter {T.saleOffer.toLowerCase()})</span>}
                <div className="mt-1 opacity-80">After accepting, use the <strong>{T.saleDeal}</strong> button to convert this {T.saleOffer.toLowerCase()} into a transaction.</div>
              </div>

              {needsApproval && (
                <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  <div className="font-black uppercase tracking-wide">Needs discount approval</div>
                  <div className="mt-0.5">
                    This price is Ksh {fmtKES(Math.round(floorPrice - effectiveAcceptAmount))} ({discountPct.toFixed(1)}%) below the approved selling price — a manager must approve it before this {T.saleOffer.toLowerCase()} can be accepted.
                  </div>
                  {onApproveDiscount && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        value={discountReason}
                        onChange={(e) => setDiscountReason(e.target.value)}
                        placeholder="Reason for approving this discount"
                        className="h-7 flex-1 border border-amber-300 bg-white px-2 text-[11px] text-slate-900 outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        disabled={saving || !discountReason.trim() || !!discountSelfBlock}
                        title={discountSelfBlock ? "You prepared this offer, so a different person must approve its discount." : undefined}
                        onClick={() => onApproveDiscount(offer, discountReason.trim())}
                        className="h-7 shrink-0 bg-amber-600 px-3 text-[10px] font-black uppercase text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Approve Discount
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Amount (KES)</label>
                  <CurrencyInput
                    value={statusForm.reservationAmount}
                    onChange={(e) => setStatusForm((f) => ({ ...f, reservationAmount: e.target.value }))}
                    inputClassName="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#0B3B2E] focus:outline-none"
                    prefix=""
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Expiry</label>
                  <input
                    type="date"
                    value={statusForm.reservationExpiryDate}
                    onChange={(e) => setStatusForm((f) => ({ ...f, reservationExpiryDate: e.target.value }))}
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#0B3B2E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Payment Status</label>
                  <AppSelect
                    value={statusForm.reservationPaymentStatus}
                    onChange={(v) => setStatusForm((f) => ({ ...f, reservationPaymentStatus: v ?? "pending" }))}
                    options={[{ value: "pending", label: "Pending" }, { value: "paid", label: "Paid" }]}
                    size="md"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-0.5 block text-xs font-semibold text-slate-700">Special Conditions</label>
                  <textarea
                    rows={2}
                    value={statusForm.specialConditions}
                    onChange={(e) => setStatusForm((f) => ({ ...f, specialConditions: e.target.value }))}
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0B3B2E] focus:outline-none"
                    placeholder="e.g. Subject to buyer's mortgage approval by 30 Nov"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Notes</label>
            <textarea rows={2} value={statusForm.negotiationNotes}
              onChange={(e) => setStatusForm((f) => ({ ...f, negotiationNotes: e.target.value }))}
              className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0B3B2E] focus:outline-none" />
          </div>
        </div>
        <div className="flex-shrink-0 flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving || needsApproval} title={needsApproval ? "Approve the discount above first" : undefined} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Update Status"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Lets a sales exec amend the reservation after an offer has already been accepted — reservation
// payment status, expiry, amount, and special conditions. The status-update modal above can only set
// these at the moment of accepting (status has no "accepted"→"accepted" transition), so without this,
// a reservation payment arriving later, or an expiry/condition needing amendment, had no way in.
// Cancelling a reservation: sales staff request it with a reason; a manager (a different person)
// approves or rejects. Only an approval withdraws the offer and frees the unit.
function CancellationModal({ offer, mode, saving, onClose, onSubmit }) {
  const feeHeld = offer.reservationAmount > 0 && offer.reservationReleaseStatus === "held";
  const req = offer.cancellationRequest || {};
  const [form, setForm] = useState({ reason: "", feeOutcome: "", note: "" });
  const reviewing = mode === "review";
  const field = "w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0B3B2E] focus:outline-none";
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col bg-white shadow-2xl sm:border sm:border-slate-200 max-h-[92dvh] rounded-t-2xl sm:rounded-none">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-800 px-4 py-3 text-white rounded-t-2xl sm:rounded-none">
          <div>
            <div className="text-sm font-extrabold uppercase tracking-wide">{reviewing ? "Review Cancellation" : "Cancel Reservation"}</div>
            <div className="text-xs font-semibold text-white/70">{offer.offerNumber} — {offer.listing?.title || ""}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
        </div>
        <div className="grid gap-3 overflow-y-auto p-5 text-xs">
          {reviewing ? (
            <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              <div className="font-semibold">Reason: {req.reason}</div>
              {req.feeOutcome && <div>Reservation fee: {req.feeOutcome === "released" ? "refund to the buyer" : "kept (forfeited)"}</div>}
              <div className="text-[11px] text-amber-700">Requested {req.requestedAt ? new Date(req.requestedAt).toLocaleString("en-KE") : ""}</div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">A manager must approve before the reservation ends and the unit becomes available again.</p>
          )}
          {!reviewing && (
            <div>
              <label className="mb-0.5 block font-semibold text-slate-700">Reason *</label>
              <textarea rows={2} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} className={field} placeholder="e.g. Buyer withdrew, financing declined" />
            </div>
          )}
          {!reviewing && feeHeld && (
            <div>
              <label className="mb-0.5 block font-semibold text-slate-700">Reservation fee of {fmtKES(offer.reservationAmount)} *</label>
              <AppSelect value={form.feeOutcome} onChange={(v) => setForm((f) => ({ ...f, feeOutcome: v ?? "" }))} size="md"
                options={[{ value: "released", label: "Refund to the buyer" }, { value: "forfeited", label: "Keep (forfeit)" }]} placeholder="Choose…" />
            </div>
          )}
          {reviewing && (
            <div>
              <label className="mb-0.5 block font-semibold text-slate-700">Note</label>
              <textarea rows={2} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} className={field} placeholder="Optional" />
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Close</button>
          {reviewing ? (
            <>
              <button type="button" disabled={saving} onClick={() => onSubmit({ decision: "rejected", note: form.note })} className="border border-rose-200 bg-white px-4 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60">Reject</button>
              <button type="button" disabled={saving} onClick={() => onSubmit({ decision: "approved", note: form.note })} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">Approve &amp; release unit</button>
            </>
          ) : (
            <button type="button" disabled={saving || !form.reason.trim() || (feeHeld && !form.feeOutcome)} onClick={() => onSubmit({ reason: form.reason, feeOutcome: form.feeOutcome })} className="bg-[#F85A00] px-4 py-1.5 text-xs font-black text-white hover:bg-[#d94f00] disabled:opacity-60">Request cancellation</button>
          )}
        </div>
      </div>
    </div>
  );
}

function ReservationDetailsModal({ offer, saving, onClose, onSubmit }) {
  const T = useTerms("saleOffer");
  const [form, setForm] = useState(() => ({
    reservationAmount: offer.reservationAmount || "",
    reservationExpiryDate: offer.reservationExpiryDate ? String(offer.reservationExpiryDate).slice(0, 10) : "",
    reservationPaymentStatus: offer.reservationPaymentStatus || "pending",
    specialConditions: offer.specialConditions || "",
  }));
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(form); }} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col bg-white shadow-2xl sm:border sm:border-slate-200 max-h-[92dvh] rounded-t-2xl sm:rounded-none">
        <div className="flex-shrink-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-800 px-4 py-3 text-white rounded-t-2xl sm:rounded-none">
          <div>
            <div className="text-sm font-extrabold uppercase tracking-wide">Reservation Details</div>
            <div className="text-xs font-semibold text-white/70">{offer.offerNumber} — {offer.listing?.title || ""}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
        </div>
        <div className="grid gap-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Amount (KES)</label>
              <CurrencyInput
                value={form.reservationAmount}
                onChange={(e) => setForm((f) => ({ ...f, reservationAmount: e.target.value }))}
                inputClassName="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#0B3B2E] focus:outline-none"
                prefix="" placeholder="Optional"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Expiry</label>
              <input type="date" value={form.reservationExpiryDate}
                onChange={(e) => setForm((f) => ({ ...f, reservationExpiryDate: e.target.value }))}
                className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#0B3B2E] focus:outline-none" />
            </div>
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reservation Payment Status</label>
              <AppSelect
                value={form.reservationPaymentStatus}
                onChange={(v) => setForm((f) => ({ ...f, reservationPaymentStatus: v ?? "pending" }))}
                options={[{ value: "pending", label: "Pending" }, { value: "paid", label: "Paid" }]}
                size="md"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Special Conditions</label>
              <textarea rows={2} value={form.specialConditions}
                onChange={(e) => setForm((f) => ({ ...f, specialConditions: e.target.value }))}
                className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0B3B2E] focus:outline-none"
                placeholder="e.g. Subject to buyer's mortgage approval by 30 Nov" />
            </div>
          </div>
        </div>
        <div className="flex-shrink-0 flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : `Save ${T.saleOffer} Reservation`}
          </button>
        </div>
      </form>
    </div>
  );
}

const SaleOffers = () => {
  const T = useTerms("saleOffer", "saleOffers", "saleListing", "saleListings", "saleBuyer", "saleBuyers", "saleAgent", "saleDeal", "saleDeals", "saleModule");
  const offerCols = useMemo(() => offerTableCols(T), [T]);
  const renderOfferRow = useMemo(() => offerRowRenderer(T), [T]);
  const renderOfferExpanded = useMemo(() => offerExpandedRenderer(T), [T]);
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz = currentCompany?._id;
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  // Opened from a dashboard figure: start with exactly the filters it names (Dec 2026)
  useArrivalFilters("/sale/offers", useLocation().state?.listFilters, (f) => ({ search: "", statusFilter: f.status || "", listingFilt: "", buyerFilt: "", page: 1 }));
  const [search, setSearch] = useTabState("/sale/offers:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [statusFilter, setStatusFilter] = useTabState("/sale/offers:statusFilter", "");
  const [listingFilt, setListingFilt] = useTabState("/sale/offers:listingFilt", "");
  const [buyerFilt,   setBuyerFilt]   = useTabState("/sale/offers:buyerFilt", "");
  const [page, setPage] = useTabState("/sale/offers:page", 1);
  const [pageSize, setPageSize] = useTabState("/sale/offers:pageSize", LIMIT);

  const [selectedIds,    setSelectedIds]    = useState(() => new Set());
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const actionMenuBtnRef = useRef(null);

  const [showCreate, setShowCreate] = useState(false);
  const [showStatus, setShowStatus] = useState(null);
  const [showReservation, setShowReservation] = useState(null);
  const [showConvertDeal, setShowConvertDeal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);

  // ── Queries ────────────────────────────────────────────────────────────────
  const { data: offersPage, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-offers", biz, debouncedSearch, statusFilter, listingFilt, buyerFilt, page, pageSize],
    queryFn: () => saleApi.listOffers({
      business: biz, limit: pageSize, page,
      ...(statusFilter     && { status:    statusFilter }),
      ...(debouncedSearch  && { search:    debouncedSearch }),
      ...(listingFilt      && { listingId: listingFilt }),
      ...(buyerFilt        && { buyerId:   buyerFilt }),
    }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });
  const offers = useMemo(() => offersPage?.data ?? [], [offersPage]);
  const total = offersPage?.total ?? 0;

  const { data: listingsPage } = useQuery({
    queryKey: ["sale-listings-ref", biz],
    queryFn: () => saleApi.listListings({ business: biz, limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const listings = useMemo(() => listingsPage?.data ?? [], [listingsPage]);

  const { data: buyersPage } = useQuery({
    queryKey: ["sale-buyers-ref", biz],
    queryFn: () => saleApi.listBuyers({ business: biz, limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const buyers = useMemo(() => buyersPage?.data ?? [], [buyersPage]);

  const { data: agentsPage } = useQuery({
    queryKey: ["sale-agents-ref", biz, "all"],
    queryFn: () => saleApi.listAgents({ business: biz, limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const agents = useMemo(() => agentsPage?.data ?? [], [agentsPage]);

  const { data: advocatesPage } = useQuery({
    queryKey: ["sale-advocates-ref", biz, "active"],
    queryFn: () => saleApi.listAdvocates({ business: biz, status: "active", limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const advocates = useMemo(() => advocatesPage?.data ?? [], [advocatesPage]);
  const advocateFormOptions = useMemo(() => advocates.map((a) => ({ value: a._id, label: a.firm ? `${a.fullName} (${a.firm})` : a.fullName })), [advocates]);

  // Same key as every other page's Sale Settings query (DashboardLayout.jsx, SaleAgents.jsx, etc.) —
  // shares the cache, no extra fetch.
  const { data: saleSettings } = useQuery({
    queryKey: ["sale-settings", biz],
    queryFn: () => saleApi.getSettings(),
    enabled: !!biz,
    staleTime: 10 * 60_000,
  });
  const chargeTypeOptions = useMemo(
    () => (saleSettings?.saleChargeTypes ?? []).filter((c) => c.isActive !== false).map((c) => ({
      value: c.code, label: c.name, calcMethod: c.calcMethod, calcValue: c.calcValue, allowTBA: c.allowTBA,
    })),
    [saleSettings]
  );

  const activeAgentOptions  = useMemo(() => agents.filter((a) => a.status === "active").map((a) => ({ value: a._id, label: `${a.agentNumber} — ${a.fullName}` })), [agents]);
  const listingFilterOptions= useMemo(() => listings.map((l) => ({ value: l._id, label: `${l.listingNumber} — ${l.title}` })), [listings]);
  const listingFormOptions  = useMemo(() => listings.filter((l) => ["available", "reserved", "under_contract"].includes(l.status)).map((l) => ({
    value: l._id, label: `${l.listingNumber} — ${l.title}`, agent: l.effectiveAgent?._id ?? null, advocate: l.effectiveAdvocate?._id ?? null, project: l.project?._id ?? l.project ?? null,
    askingPrice: l.askingPrice, size: l.grossArea ?? l.size ?? null, monthlyServiceCharge: l.monthlyServiceCharge ?? null,
  })), [listings]);
  const buyerFilterOptions  = useMemo(() => buyers.map((b) => ({ value: b._id, label: `${b.fullName}${b.buyerNumber ? ` (${b.buyerNumber})` : ""}` })), [buyers]);
  const buyerFormOptions    = useMemo(() => buyers.map((b) => ({ value: b._id, label: `${b.buyerNumber} — ${b.fullName}` })), [buyers]);

  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: ["sale-offers", biz] }), [queryClient, biz]);
  // Offer create/accept/reject/withdraw/delete/convert change the listing status server-side
  // (available <-> reserved <-> under_contract) and move the conversion-funnel counts.
  const invalidateWithListings = useCallback(() => {
    invalidate();
    queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] });
    queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] });
    queryClient.invalidateQueries({ queryKey: ["sale-funnel", biz] });
  }, [invalidate, queryClient, biz]);

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleCreate = async (form) => {
    if (!form.listing || !form.buyer || !form.offerAmount) {
      toast.warn(`${T.saleListing}, ${T.saleBuyer.toLowerCase()} and ${T.saleOffer.toLowerCase()} amount are required`);
      return;
    }
    setSaving(true);
    try {
      await saleApi.createOffer({ ...form, business: biz });
      toast.success(`${T.saleOffer} recorded`);
      setShowCreate(false);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to record ${T.saleOffer.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusUpdate = async (statusForm) => {
    if (!statusForm.status) { toast.warn("Select a status"); return; }
    setSaving(true);
    try {
      await saleApi.updateOfferStatus(showStatus._id, { ...statusForm, business: biz });
      toast.success(`${T.saleOffer} status updated`);
      setShowStatus(null);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update status");
    } finally {
      setSaving(false);
    }
  };

  const [showCancellation, setShowCancellation] = useState(null); // { offer, mode: "request" | "review" }
  const handleCancellation = async (payload) => {
    const { offer, mode } = showCancellation;
    setSaving(true);
    try {
      if (mode === "review") await saleApi.decideOfferCancellation(offer._id, payload);
      else await saleApi.requestOfferCancellation(offer._id, payload);
      toast.success(mode === "review"
        ? (payload.decision === "approved" ? "Reservation cancelled — unit released" : "Cancellation request rejected")
        : "Cancellation requested — waiting for a manager's approval");
      setShowCancellation(null);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update the cancellation");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateReservation = async (form) => {
    setSaving(true);
    try {
      await saleApi.updateOfferReservationDetails(showReservation._id, form);
      toast.success("Reservation details updated");
      setShowReservation(null);
      invalidate();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update reservation details");
    } finally {
      setSaving(false);
    }
  };

  // Clears the discount-approval gate so the offer can then be accepted — keeps the status modal
  // open (merging the result into showStatus) so the agent can immediately continue to Accept.
  const handleApproveDiscount = async (offer, reason) => {
    setSaving(true);
    try {
      const updated = await saleApi.approveOfferDiscount(offer._id, { reason });
      toast.success("Discount approved");
      setShowStatus((prev) => (prev && prev._id === offer._id ? { ...prev, ...updated } : prev));
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to approve discount");
    } finally {
      setSaving(false);
    }
  };

  const handleAcceptCounter = useCallback(async (offer) => {
    if (!await confirm({
      title: `Accept Counter ${T.saleOffer}`,
      message: `Accept the counter ${T.saleOffer.toLowerCase()} of ${fmtKES(offer.counterOfferAmount)} for ${offer.offerNumber}? The original ${T.saleOffer.toLowerCase()} was ${fmtKES(offer.offerAmount)}.`,
      confirmText: "Accept Counter",
    })) return;
    setSaving(true);
    try {
      await saleApi.updateOfferStatus(offer._id, {
        status: "accepted",
        negotiationNotes: "Counter offer accepted by buyer",
        business: biz,
      });
      toast.success(`Counter ${T.saleOffer.toLowerCase()} accepted — ${T.saleOffer.toLowerCase()} is now Accepted`);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to accept counter ${T.saleOffer.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  }, [confirm, biz, invalidateWithListings, T.saleOffer]);

  const handleRejectCounter = useCallback(async (offer) => {
    if (!await confirm({
      title: `Reject Counter ${T.saleOffer}`,
      message: `Reject the counter ${T.saleOffer.toLowerCase()} for ${offer.offerNumber}? The ${T.saleOffer.toLowerCase()} status will be marked as rejected.`,
      confirmText: "Reject",
      isDangerous: true,
    })) return;
    setSaving(true);
    try {
      await saleApi.updateOfferStatus(offer._id, {
        status: "rejected",
        negotiationNotes: "Counter offer rejected by buyer",
        business: biz,
      });
      toast.success(`${T.saleOffer} rejected`);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to reject ${T.saleOffer.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  }, [confirm, biz, invalidateWithListings, T.saleOffer]);

  const handleReleaseReservation = useCallback(async (offer, outcome) => {
    const isForfeit = outcome === "forfeited";
    if (!await confirm({
      title: isForfeit ? "Forfeit Reservation" : "Release Reservation",
      message: isForfeit
        ? `Forfeit the ${fmtKES(offer.reservationAmount)} reservation held on ${offer.offerNumber}? This cannot be undone.`
        : `Release the ${fmtKES(offer.reservationAmount)} reservation held on ${offer.offerNumber} back to the buyer? This cannot be undone.`,
      confirmText: isForfeit ? "Forfeit" : "Release",
      isDangerous: isForfeit,
    })) return;
    setSaving(true);
    try {
      await saleApi.releaseOfferReservation(offer._id, { outcome });
      toast.success(isForfeit ? "Reservation forfeited" : "Reservation released");
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update the reservation");
    } finally {
      setSaving(false);
    }
  }, [confirm, invalidateWithListings]);

  const handleConvertDeal = async (dealForm) => {
    if (!dealForm.agreedPrice) { toast.warn("Agreed price is required"); return; }
    setConverting(true);
    try {
      // Same shape as SaleDeals.jsx's own handleSave — depositMode/depositValue/installmentCount/
      // frequency/firstInstallmentDate/scheduleRows only drive the generator in the shared
      // DealFormModal, never sent to the API directly; scheduleRows is saved separately via
      // setSchedule once the new deal's id exists. listing/buyer are harmless to include —
      // createDealFromOffer always uses the offer's own listing/buyer regardless.
      const {
        commOverrideEnabled, commissionRateOverride, commissionTypeOverride, commissionAmountOverride,
        depositMode, depositValue, installmentCount, frequency, firstInstallmentDate, scheduleRows,
        ...baseForm
      } = dealForm;
      const payload = { ...baseForm, agreedPrice: Number(dealForm.agreedPrice), agent: dealForm.agent || undefined, advocate: dealForm.advocate || undefined, expectedClosingDate: dealForm.expectedClosingDate || undefined };
      if (dealForm.agent && commOverrideEnabled) {
        if (commissionRateOverride !== "") payload.commissionRateOverride = Number(commissionRateOverride);
        if (commissionTypeOverride !== "") payload.commissionTypeOverride = commissionTypeOverride;
        if (commissionAmountOverride !== "") payload.commissionAmountOverride = Number(commissionAmountOverride);
      }

      const newDeal = await saleApi.createDealFromOffer(showConvertDeal._id, payload);
      if (scheduleRows?.length) {
        try {
          await saleApi.setSchedule({ dealId: newDeal._id, items: scheduleRows });
        } catch (scheduleErr) {
          toast.warn(scheduleErr?.response?.data?.message || `${T.saleDeal} created, but the payment schedule couldn't be saved — set it up from the ${T.saleDeal.toLowerCase()}'s Schedule tab.`);
        }
      }
      toast.success(`${T.saleDeal} created! View it in the ${T.saleDeals} section.`);
      setShowConvertDeal(null);
      invalidateWithListings();
      queryClient.invalidateQueries({ queryKey: ["sale-deals", biz] });
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to create ${T.saleDeal.toLowerCase()}`);
    } finally {
      setConverting(false);
    }
  };

  const handleDelete = useCallback(async (offer) => {
    if (!await confirm({
      title: `Delete ${T.saleOffer}`,
      message: `Permanently delete ${T.saleOffer.toLowerCase()} ${offer.offerNumber}? This cannot be undone.`,
      confirmText: "Delete",
      isDangerous: true,
    })) return;
    try {
      await saleApi.deleteOffer(offer._id);
      toast.success(`${T.saleOffer} deleted`);
      invalidateWithListings();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete");
    }
  }, [confirm, invalidateWithListings, T.saleOffer]);

  const printOffer = useCallback((offer) => {
    const co = currentCompany || {};
    const listing = offer.listing || {};
    const buyer = offer.buyer || {};
    const agent = offer.agent || null;
    const kes = (v) => `KES ${money(v)}`;
    const status = offer.status || "pending";
    // The Offer Letter's Purchase Price is whatever's actually on the table for this offer — the
    // accepted/countered figure once there is one, otherwise the buyer's own offer — never the
    // listing's standalone asking price, which may already differ from what's being proposed here.
    const purchasePrice = Number(offer.counterOfferAmount || offer.offerAmount || 0);
    const charges = Array.isArray(offer.additionalCharges) ? offer.additionalCharges : [];
    const totalPayable = purchasePrice + charges.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    // Doc requirement (Step 3): "any special discount must be approved before the final Offer
    // Letter is issued" — surfaced here as a visible on-document warning rather than a hard block,
    // since a sales exec legitimately prints drafts for internal/customer review before that gate
    // (enforced for real at offer-acceptance time, see offersController.updateOfferStatus).
    const pendingDiscount = purchasePrice < Number(listing.approvedPrice ?? listing.askingPrice ?? 0) && !offer.discountApprovedAt;
    // Company-editable wording (Step 3's "standard company template" requirement) — ONE continuous
    // document template, split on the {chargesTable} marker into what prints before vs. after the
    // system-generated charges table/totals/signatures (which stay structured either way).
    const tpl = saleSettings?.offerLetterTemplate || {};
    const letterVars = {
      buyerName: buyer.fullName || T.saleBuyer, listingTitle: listing.title || "", unitNumber: listing.unitNumber || "",
      propertyType: listing.propertyType || "", companyName: co.companyName || co.name || "",
      today: shortDate(Date.now()), offerNumber: offer.offerNumber || "",
      validUntil: offer.validityDate ? shortDate(offer.validityDate) : "",
      purchasePrice: money(purchasePrice), totalPayable: money(totalPayable),
    };
    const { before, after } = splitOnChargesTable(tpl.body || OFFER_LETTER_DEFAULTS.body);
    const introText = fillOfferLetterPlaceholders(before, letterVars);
    const closingText = fillOfferLetterPlaceholders(after, letterVars);
    // Extra, offer-specific context folded into the body as its own labeled paragraphs — a formal
    // document reads these as part of the letter, not as UI "note cards" bolted onto the side.
    const extraParagraphs = [
      pendingDiscount ? "IMPORTANT: This price is below the approved selling price and has not yet been approved by management — it cannot be accepted until approved." : "",
      offer.negotiationNotes ? `Negotiation Notes: ${offer.negotiationNotes}` : "",
      offer.notes ? `Additional Notes: ${offer.notes}` : "",
      offer.specialConditions ? `Special Conditions: ${offer.specialConditions}` : "",
    ].filter(Boolean).join("\n\n");
    const bodyAfter = [closingText.trim(), extraParagraphs].filter(Boolean).join("\n\n");

    const printed = printLegalDocument({
      company: co,
      docTitle: "Offer Letter",
      docNumber: offer.offerNumber || "",
      date: offer.createdAt || Date.now(),
      recipient: {
        name: buyer.fullName || "—",
        lines: [
          buyer.buyerNumber ? `${T.saleBuyer} Ref: ${buyer.buyerNumber}` : "",
          buyer.phone, buyer.email,
          buyer.idNumber ? `ID / Passport: ${buyer.idNumber}` : "",
        ],
      },
      subject: `RE: OFFER OF SALE — ${listing.title || listing.listingNumber || ""}${listing.unitNumber ? ` (${listing.unitNumber})` : ""}`,
      bodyBefore: introText,
      table: {
        columns: [
          { label: "Item", value: (r) => r.label },
          { label: "Amount (KES)", align: "right", value: (r) => money(r.amount) },
        ],
        // Each financial item its own line — never combined into a single property purchase price
        // (the doc's own "Critical System Requirement" for this document).
        rows: [
          { label: "Property Purchase Price", amount: purchasePrice },
          ...charges.map((c) => ({ label: c.label, amount: c.amount })),
        ],
        totalRow: ["Total Amount Payable", kes(totalPayable)],
      },
      amountWords: { amount: totalPayable, currency: "KES" },
      bodyAfter,
      signatures: [
        { label: "For and on behalf of the Company:", name: co.companyName || co.name || "", role: "Authorised Officer" },
        { label: "Accepted and agreed by the Buyer:", name: buyer.fullName || "", role: buyer.idNumber ? `ID/Passport: ${buyer.idNumber}` : "" },
        ...(agent ? [{ label: "Sales Agent:", name: agent.fullName || "", role: agent.agentNumber ? `Agent Ref: ${agent.agentNumber}` : "" }] : []),
      ],
      footerNote: status === "accepted" ? "Status: Accepted" : status === "rejected" ? "Status: Rejected" : status === "negotiating" ? "Status: Under negotiation" : "Status: Pending",
    });
    if (!printed) toast.warn(`Allow pop-ups to print the ${T.saleOffer.toLowerCase()}`);
  }, [currentCompany, saleSettings, T.saleOffer, T.saleBuyer, T.saleListing, T.saleAgent]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const overdueCount = useMemo(() => offers.filter((o) => isOfferOverdue(o.validityDate, o.status)).length, [offers]);

  // Checkbox selection for the bulk "Actions ▾" menu — separate from any row click.
  const isChecked   = useCallback((row) => selectedIds.has(row._id), [selectedIds]);
  const onCheckRow  = useCallback((row) => setSelectedIds((prev) => {
    const next = new Set(prev);
    next.has(row._id) ? next.delete(row._id) : next.add(row._id);
    return next;
  }), []);
  const allChecked  = offers.length > 0 && offers.every((o) => selectedIds.has(o._id));
  const someChecked = selectedIds.size > 0 && !allChecked;
  const onCheckAll  = useCallback(() => setSelectedIds((prev) =>
    (offers.length > 0 && offers.every((o) => prev.has(o._id))) ? new Set() : new Set(offers.map((o) => o._id))
  ), [offers]);
  const menuOffer      = selectedIds.size === 1 ? offers.find((o) => selectedIds.has(o._id)) : null;
  const menuHasOneSel  = !!menuOffer;
  const menuIsAccepted = menuOffer?.status === "accepted";
  const menuCanRelease = ["accepted", "expired"].includes(menuOffer?.status) && menuOffer?.reservationReleaseStatus === "held" && menuOffer?.reservationAmount > 0;
  const menuCancelPending = menuOffer?.cancellationRequest?.decision === "pending";
  const closeMenuAnd   = (fn) => () => { setActionMenuOpen(false); fn(menuOffer); };
  usePruneSelection(offers, setSelectedIds);
  const { bulkBusy, runBulkAction } = useBulkAction();
  const bulkOffers = useMemo(
    () => offers.filter((o) => selectedIds.has(o._id) && ["pending", "rejected", "expired", "withdrawn"].includes(o.status)),
    [offers, selectedIds]
  );
  const handleBulkDelete = () => {
    setActionMenuOpen(false);
    runBulkAction({
      items: bulkOffers, call: (o) => saleApi.deleteOffer(o._id),
      verb: "Delete", pastVerb: "deleted", noun: T.saleOffers.toLowerCase(), labelOf: (o) => o.offerNumber, dangerous: true,
      message: `Permanently delete ${bulkOffers.length} ${T.saleOffers.toLowerCase()}? Only pending, rejected, expired and withdrawn ones are included. This cannot be undone.`,
      onDone: ({ failed }) => { setSelectedIds(new Set(failed.map((f) => f.item._id))); return invalidateWithListings(); },
    });
  };

  // Print, the time-sensitive Accept/Reject Counter and the primary status-progression action stay
  // inline; the less-frequent reservation/convert/delete actions move to the "Actions ▾" menu.
  const renderOfferActions = useCallback((o) => {
    const hasCounter = !!o.counterOfferAmount;
    const isCounterActive = o.status === "negotiating" && hasCounter;
    return (
      <div className="inline-flex flex-nowrap justify-end gap-0.5">
        <button onClick={() => printOffer(o)} title="Print" className="shrink-0 border border-[#B7C9C0] bg-white px-1.5 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
          <FaPrint size={9} />
        </button>
        {isCounterActive && (
          <>
            <button onClick={() => handleAcceptCounter(o)} disabled={saving} title={`Accept Counter ${T.saleOffer}`} className="inline-flex shrink-0 items-center gap-1 border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40">
              <FaCheck size={9} />
            </button>
            <button onClick={() => handleRejectCounter(o)} disabled={saving} title={`Reject Counter ${T.saleOffer}`} className="inline-flex shrink-0 items-center gap-1 border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40">
              <FaTimes size={9} />
            </button>
          </>
        )}
        {["pending", "negotiating"].includes(o.status) && (
          <button title={isCounterActive ? "Edit Counter / Change Status" : "Update Status"} onClick={() => setShowStatus(o)} className="inline-flex shrink-0 items-center gap-1 border border-[#B7C9C0] bg-white px-1.5 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
            <FaEdit size={9} />
          </button>
        )}
      </div>
    );
  }, [printOffer, saving, handleAcceptCounter, handleRejectCounter, T.saleOffer]);

  const buildReportFilters = () => ({
    business: biz,
    ...(statusFilter    && { status:    statusFilter }),
    ...(debouncedSearch && { search:    debouncedSearch }),
    ...(listingFilt     && { listingId: listingFilt }),
    ...(buyerFilt       && { buyerId:   buyerFilt }),
  });
  const reportColumns = [
    { label: `${T.saleOffer} No.`, value: (o) => o.offerNumber },
    { label: "Property", value: (o) => o.listing?.title || o.listing?.listingNumber || "—" },
    { label: T.saleBuyer, value: (o) => o.buyer?.fullName || "—" },
    { label: T.saleAgent, value: (o) => o.agent?.fullName || "—" },
    { label: `${T.saleOffer} Amount (KES)`, align: "right", value: (o) => money(o.offerAmount) },
    { label: "Counter / Final (KES)", align: "right", value: (o) => (o.counterOfferAmount ? money(o.counterOfferAmount) : "—") },
    { label: "Validity", value: (o) => (o.validityDate ? shortDate(o.validityDate) : "—") },
    { label: "Status", value: (o) => o.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && `Status: ${statusFilter}`,
      listingFilt && listings.find((l) => l._id === listingFilt)?.title,
      buyerFilt && buyers.find((b) => b._id === buyerFilt)?.fullName,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listOffers, buildReportFilters()), ({ rows }) => ({
      title: T.saleOffers,
      subtitle: described.join(" · ") || `All ${T.saleOffers.toLowerCase()}`,
      company: currentCompany,
      columns: reportColumns,
      rows,
      totalsRow: ["TOTAL", "", "", "", money(rows.reduce((s, o) => s + Number(o.offerAmount || 0), 0)), "", "", ""],
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listOffers, buildReportFilters()), ({ rows }) => ({
      filename: "offers",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <div className="flex-1 min-h-0 flex flex-col gap-1">
        {/* Filter bar */}
        <SaleFilterBar
          leading={overdueCount > 0 ? <span className="shrink-0 font-mono text-[9px] font-black text-rose-600">{overdueCount} past validity</span> : null}
          onReset={() => { setSearch(""); setStatusFilter(""); setListingFilt(""); setBuyerFilt(""); setPage(1); }}
          activeCount={[search, statusFilter, listingFilt, buyerFilt].filter(Boolean).length}
          trailing={
            <>
              <SalePrintButton onClick={printReport} busy={printing} disabled={isFetching || total === 0} />
              <SaleExportButton onClick={exportReport} busy={exporting} disabled={isFetching || total === 0} />
              <ListToolbar.Button variant="outline" onClick={invalidate}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
              {selectedIds.size > 0 && (
                <span className="shrink-0 text-[10px] font-semibold text-slate-500 tabular-nums">{selectedIds.size} selected</span>
              )}
              <ListToolbar.Button ref={actionMenuBtnRef} icon={FaEllipsisV} variant="outline" onClick={() => setActionMenuOpen((open) => !open)}>
                Actions
              </ListToolbar.Button>
              <ListToolbar.Menu open={actionMenuOpen} onClose={() => setActionMenuOpen(false)} anchorRef={actionMenuBtnRef} width="w-56">
                <div className="border-b border-gray-100 bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    {menuOffer ? menuOffer.offerNumber : selectedIds.size > 1 ? `${selectedIds.size} selected` : `No ${T.saleOffer.toLowerCase()} selected`}
                  </p>
                </div>
                <ListToolbar.MenuItem icon={FaEdit} disabled={!menuIsAccepted} onClick={closeMenuAnd(setShowReservation)}>
                  Edit Reservation Details
                  {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                  {menuHasOneSel && !menuIsAccepted && <span className="ml-auto text-[10px] text-slate-400">not accepted</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaUnlockAlt} disabled={!menuCanRelease} onClick={closeMenuAnd((o) => handleReleaseReservation(o, "released"))}>
                  Release Reservation
                  {menuHasOneSel && !menuCanRelease && <span className="ml-auto text-[10px] text-slate-400">n/a</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaBan} className="text-rose-600" disabled={!menuCanRelease} onClick={closeMenuAnd((o) => handleReleaseReservation(o, "forfeited"))}>
                  Forfeit Reservation
                  {menuHasOneSel && !menuCanRelease && <span className="ml-auto text-[10px] text-slate-400">n/a</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaBan} className="text-rose-600" disabled={!menuIsAccepted || menuCancelPending} onClick={closeMenuAnd((o) => setShowCancellation({ offer: o, mode: "request" }))}>
                  Cancel Reservation
                  {menuHasOneSel && menuCancelPending && <span className="ml-auto text-[10px] text-slate-400">pending</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaCheck} disabled={!menuCancelPending} onClick={closeMenuAnd((o) => setShowCancellation({ offer: o, mode: "review" }))}>
                  Review Cancellation
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaHandshake} disabled={!menuIsAccepted} onClick={closeMenuAnd(setShowConvertDeal)}>
                  Convert to {T.saleDeal}
                  {menuHasOneSel && !menuIsAccepted && <span className="ml-auto text-[10px] text-slate-400">not accepted</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem
                  icon={FaTrash}
                  className="text-red-600"
                  disabled={!menuHasOneSel || !["pending", "rejected", "expired", "withdrawn"].includes(menuOffer?.status)}
                  onClick={closeMenuAnd(handleDelete)}
                >
                  Delete
                </ListToolbar.MenuItem>
                {selectedIds.size > 1 && (
                  <ListToolbar.MenuItem icon={FaTrash} className="text-red-600" disabled={!bulkOffers.length || bulkBusy} onClick={handleBulkDelete}>
                    Delete selected
                    <span className="ml-auto text-[10px] text-slate-400">{bulkOffers.length || "none deletable"}</span>
                  </ListToolbar.MenuItem>
                )}
              </ListToolbar.Menu>
              <ListToolbar.Button icon={FaPlus} onClick={() => setShowCreate(true)}>
                New {T.saleOffer}
              </ListToolbar.Button>
            </>
          }
        >
          <FilterSearch
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder={`${T.saleOffer} no. / ${T.saleListing.toLowerCase()} / ${T.saleBuyer.toLowerCase()}…`}
          />
          <AppSelect value={statusFilter} onChange={(v) => { setStatusFilter(v ?? ""); setPage(1); }} options={OFFER_STATUS_FILTER_OPTIONS} placeholder="All Statuses" clearable compact />
          <AppSelect value={listingFilt} onChange={(v) => { setListingFilt(v ?? ""); setPage(1); }} options={listingFilterOptions} placeholder={`All ${T.saleListings}`} clearable compact searchable />
          <AppSelect value={buyerFilt} onChange={(v) => { setBuyerFilt(v ?? ""); setPage(1); }} options={buyerFilterOptions} placeholder={`All ${T.saleBuyers}`} clearable compact searchable />
        </SaleFilterBar>

        {/* Table */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
          <MilikTable
            columns={offerCols}
            rows={offers}
            loading={isFetching && offers.length === 0}
            refreshing={isPlaceholderData}
            empty={`No ${T.saleOffers.toLowerCase()} found.`}
            rowClassName={offerRowClassName}
            onRowClick={onCheckRow}
            checkboxes
            allChecked={allChecked}
            someChecked={someChecked}
            onCheckAll={onCheckAll}
            isChecked={isChecked}
            onCheckRow={onCheckRow}
            renderRow={renderOfferRow}
            renderExpanded={renderOfferExpanded}
            renderActions={renderOfferActions}
            actionsWidth="110px"
          />
          <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label={T.saleOffers.toLowerCase()} />
        </div>
      </div>

      {/* Create Offer Modal */}
      {showCreate && (
        <CreateOfferModal saving={saving} listingFormOptions={listingFormOptions} buyerFormOptions={buyerFormOptions} activeAgentOptions={activeAgentOptions} chargeTypeOptions={chargeTypeOptions} onClose={() => setShowCreate(false)} onSubmit={handleCreate} />
      )}

      {/* Status Update Modal */}
      {showStatus && (
        <OfferStatusModal offer={showStatus} saving={saving} saleSettings={saleSettings} onClose={() => setShowStatus(null)} onSubmit={handleStatusUpdate} onApproveDiscount={handleApproveDiscount} />
      )}

      {/* Reservation Details Modal (accepted offers only) */}
      {showCancellation && (
        <CancellationModal offer={showCancellation.offer} mode={showCancellation.mode} saving={saving} onClose={() => setShowCancellation(null)} onSubmit={handleCancellation} />
      )}
      {showReservation && (
        <ReservationDetailsModal offer={showReservation} saving={saving} onClose={() => setShowReservation(null)} onSubmit={handleUpdateReservation} />
      )}

      {/* Convert to Deal — the same DealFormModal the Deals page itself uses, just pre-filled from the
          offer (listing/buyer locked read-only, agreed price seeded from the accepted/countered amount,
          the offer's own comparison tiles shown at top) via the `offer` prop. */}
      {showConvertDeal && (
        <DealFormModal
          editingId=""
          offer={showConvertDeal}
          initial={{
            listing: showConvertDeal.listing?._id || showConvertDeal.listing || "",
            buyer: showConvertDeal.buyer?._id || showConvertDeal.buyer || "",
            agent: showConvertDeal.agent?._id || showConvertDeal.agent || "",
            advocate: (() => {
              const listingId = showConvertDeal.listing?._id || showConvertDeal.listing || "";
              const suggested = listingFormOptions.find((o) => o.value === listingId)?.advocate;
              return suggested && advocateFormOptions.some((o) => o.value === suggested) ? suggested : "";
            })(),
            agreedPrice: String(showConvertDeal.counterOfferAmount || showConvertDeal.offerAmount || ""),
            additionalCharges: showConvertDeal.additionalCharges || [],
            paymentPlan: "installment",
            dealDate: todayISO(),
            expectedClosingDate: "",
            notes: `Converted from ${T.saleOffer.toLowerCase()} ${showConvertDeal.offerNumber}`,
            commOverrideEnabled: false, commissionRateOverride: "", commissionTypeOverride: "", commissionAmountOverride: "",
            ...blankScheduleGeneratorFields,
          }}
          saving={converting}
          listingFormOptions={listingFormOptions}
          buyerOptions={buyerFormOptions}
          agentFormOptions={activeAgentOptions}
          agents={agents}
          advocateFormOptions={advocateFormOptions}
          saleSettings={saleSettings}
          onClose={() => setShowConvertDeal(null)}
          onSubmit={handleConvertDeal}
        />
      )}
    </PropertySaleShell>
  );
};

export default SaleOffers;
