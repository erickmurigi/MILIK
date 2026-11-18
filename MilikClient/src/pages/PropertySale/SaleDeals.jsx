import React, { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import {
  FaBan, FaBuilding, FaCalendarAlt, FaCheck, FaCheckDouble, FaEdit, FaEnvelope, FaFileAlt, FaFileInvoiceDollar, FaLink, FaMoneyBillWave,
  FaPlus, FaPrint, FaRedoAlt, FaSearch, FaSms, FaTimes, FaTrash, FaUpload, FaUser,
} from "react-icons/fa";
import CwSmsModal from "../CarWash/CwSmsModal";
import SaleEmailModal from "./SaleEmailModal";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch, FilterDateRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import { saleApi, fmtKES, todayISO } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import CurrencyInput from "../../components/common/CurrencyInput";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { exportAfterFetch, exportToExcel, fetchAllPages, money, printAfterFetch, printNow, printSaleDocument, shortDate } from "./salePrint";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { printPaymentReceiptById } from "./SalePaymentReceipt";
import { printDealSummaryById } from "./SaleDealSummary";
import { printDealStatementById } from "./SaleDealStatement";
import { printInvoice, printInvoiceById } from "./SaleInvoicePrint";
import { printLegalDocument } from "../../utils/legalDocKit";
import { SALE_AGREEMENT_DEFAULTS, fillSaleAgreementPlaceholders, splitOnPaymentSchedule } from "../../utils/saleAgreementTemplate";
import { useTerms } from "../../hooks/useTerm";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import StatusBadge from "../../components/common/StatusBadge";
import MilikTable from "../../components/common/MilikTable";
import DealFormModal from "./SaleDealFormModal";
import { PAYMENT_PLAN_LABEL, ScheduleRowsEditor, blankScheduleGeneratorFields } from "./SaleScheduleGenerator";
import { DEPOSIT_ONLY_BADGE_CLASS } from "./SaleProjectShared";
import { ConfirmDepositModal, DepositPanel } from "./SaleDepositOnly";
import PaymentAllocationFields from "./PaymentAllocationFields";
import { buildChargeObligations, computeAllocationState, distributeAmount } from "./paymentAllocation";

// Local override, not the shared utils/formStyles.js — that file's labelClass/inputClass predate the
// bold-value-matches-label-weight convention now standard across PropertySale forms (see
// SaleActivityFormModal.jsx / AppSelect.jsx's label and selected-value weight).
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const textareaClass = "w-full border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const REFERENCE_REQUIRED_METHODS = ["mpesa", "bank_transfer", "cheque"];

const PAGE_SIZE = 50;

const DEAL_STATUS_MAP = {
  active:    "border-[#B7C9C0] bg-[#F1F6F3] text-[#0B3B2E]",
  closed:    "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled: "border-slate-200 bg-slate-50 text-slate-500",
};

// Whether the sale agreement has been officially confirmed EXECUTED by the company's own lawyers —
// never inferred from a reservation, a deposit, or a plain document upload (see SaleDeal.js's
// legalStatus comment). "Not Prepared" is the default for every existing deal.
const LEGAL_STATUSES = [
  { value: "not_prepared",     label: "Not Yet Prepared" },
  { value: "under_preparation",label: "Under Legal Preparation" },
  { value: "sent_to_customer", label: "Sent to Customer" },
  { value: "pending_signature",label: "Pending Signature" },
  { value: "signed_confirmed", label: "Signed / Executed — Lawyer Confirmed" },
  { value: "cancelled",        label: "Cancelled" },
];
const LEGAL_STATUS_LABEL = Object.fromEntries(LEGAL_STATUSES.map((s) => [s.value, s.label]));
const LEGAL_STATUS_BADGE = {
  not_prepared:      "border-slate-200 bg-slate-50 text-slate-500",
  under_preparation: "border-amber-200 bg-amber-50 text-amber-700",
  sent_to_customer:  "border-blue-200 bg-blue-50 text-blue-700",
  pending_signature: "border-amber-200 bg-amber-50 text-amber-700",
  signed_confirmed:  "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled:         "border-rose-200 bg-rose-50 text-rose-700",
};

const blankDealForm = {
  listing: "", buyer: "", agent: "", advocate: "", agreedPrice: "", additionalCharges: [], paymentPlan: "installment",
  dealDate: todayISO(), expectedClosingDate: "", notes: "",
  commOverrideEnabled: false, commissionRateOverride: "", commissionTypeOverride: "", commissionAmountOverride: "",
  // Deal-negotiated commission release schedule (buyer/broker agreed different terms for this one deal) —
  // only ever sent on create; releaseScheduleOverrideEnabled off means "use the company default", same as
  // today. The two tier arrays are seeded from the company schedule once the toggle is switched on.
  releaseScheduleOverrideEnabled: false, brokerCommissionTiersOverride: [], ownerCommissionTiersOverride: [],
  // depositMode/depositValue/installmentCount/frequency/firstInstallmentDate/scheduleRows — the schedule
  // preview's own inputs, never sent to the API (handleSave strips them before building the
  // create/update payload; only the resulting scheduleRows get saved, via a separate setSchedule call
  // chained after the deal itself is created).
  ...blankScheduleGeneratorFields,
};

const PAYMENT_TYPES   = ["deposit", "installment", "final_payment", "other"];
const PAYMENT_METHODS = ["cash", "mpesa", "bank_transfer", "cheque", "other"];
const fmtLabel        = (s) => (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const PAYMENT_TYPE_OPTIONS   = PAYMENT_TYPES.map((t) => ({ value: t, label: fmtLabel(t) }));
const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((m) => ({ value: m, label: fmtLabel(m) }));
const DEAL_STATUS_OPTIONS    = [{ value: "active", label: "Active" }, { value: "closed", label: "Closed" }, { value: "cancelled", label: "Cancelled" }];
const blankPayForm    = { amount: "", paymentType: "installment", paymentMethod: "bank_transfer", cashbook: "", reference: "", paymentDate: todayISO(), notes: "", collectionMethod: "direct", advocate: "", allocations: [] };

const dealTableCols = (T, withAdvocate) => [
  { label: `${T.saleDeal} No.`, width: "8%" },
  { label: "Property", width: "20%" },
  { label: T.saleBuyer, width: "20%" },
  { label: T.saleAgent, width: "11%" },
  ...(withAdvocate ? [{ label: T.saleAdvocate, width: "11%" }] : []),
  { label: "Agreed Price", align: "right", width: "13%" },
  { label: "Paid",         align: "right", width: "9%" },
  { label: "Balance",      align: "right", width: "9%" },
  { label: "Status", width: "5%" },
];

// Server supplies `balance` on every deal payload; fall back to the local computation only if absent.
const dealBalance = (d) => d?.balance ?? ((d?.agreedPrice || 0) - (d?.totalPaid || 0));

const blankCloseForm = () => ({ actualClosingDate: todayISO(), titleTransferDate: "", handoverNotes: "", stampDutyAmount: "", stampDutyCashbook: "" });

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
// Listing No. / Buyer No. get their own columns (not a subtext line) so every cell stays single-line —
// the Agreed Price progress bar is the one deliberate exception, same as Projects' own Progress column.
// Deposit-only deals: the server's totalPaid/balance already mean deposit confirmed / still to confirm.
const isDepositOnly = (d) => d?.collectionMode === "deposit_only";
const collectedPct = (d) => {
  const target = isDepositOnly(d) ? d.depositAmount : d?.agreedPrice;
  return target > 0 ? Math.min(100, Math.round(((d.totalPaid || 0) / target) * 100)) : 0;
};

const renderDealRow = (row, withAdvocate) => {
  const balance = dealBalance(row);
  const pct = collectedPct(row);
  const depositOnly = isDepositOnly(row);
  return (
    <>
      <td className="px-3 py-1.5 font-mono font-bold text-[#0B3B2E] border-r border-gray-100">{row.dealNumber}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 max-w-[220px]">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-semibold text-slate-800">{row.listing?.title || "—"}</span>
          {depositOnly && <span className={DEPOSIT_ONLY_BADGE_CLASS} title={`Buyer pays a ${row.depositPct ?? ""}% deposit to the programme — Paid/Balance show the deposit`}>Deposit</span>}
        </div>
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 max-w-[220px] truncate font-semibold text-slate-800" title={row.buyer?.fullName || ""}>{row.buyer?.fullName || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.agent?.fullName || <span className="italic text-slate-400">None</span>}</td>
      {withAdvocate && (
        <td className="px-3 py-1.5 border-r border-gray-100 max-w-[160px] truncate text-slate-600" title={row.advocate?.fullName || ""}>{row.advocate?.fullName || <span className="italic text-slate-400">None</span>}</td>
      )}
      <td className="px-3 py-1.5 border-r border-gray-100 text-right">
        <div className="font-bold text-slate-900">{fmtKES(row.agreedPrice)}</div>
        <div className="mt-0.5 h-1 w-full overflow-hidden bg-slate-100">
          <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-emerald-700" title={depositOnly ? `Deposit confirmed of ${fmtKES(row.depositAmount || 0)}` : undefined}>{fmtKES(row.totalPaid || 0)}</td>
      <td className={`px-3 py-1.5 border-r border-gray-100 text-right font-black ${balance > 0 ? "text-rose-700" : "text-emerald-700"}`}>{fmtKES(balance)}</td>
      <td className="px-3 py-1.5">
        <StatusBadge status={row.status} map={DEAL_STATUS_MAP} />
      </td>
    </>
  );
};

// The deal's broker (agent) commission summary in the detail panel
function DealCommissionBlock({ comm }) {
  return (
    <>
      <div className="flex-shrink-0 flex items-center border-t border-slate-200 px-4 py-1.5 mt-1">
        <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Commission</span>
      </div>
      <div className="px-4 py-2 text-xs space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">{comm.agent?.fullName || "—"}</span>
          <span className="font-black text-slate-900">{fmtKES(comm.commissionAmount)}</span>
        </div>
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-slate-400">Rate: {comm.commissionRate}{comm.commissionType === "percentage" ? "%" : " KES flat"}</span>
          <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
            comm.status === "paid" ? "border-emerald-200 bg-emerald-50 text-emerald-700"
            : comm.status === "approved" ? "border-[#B7C9C0] bg-[#F1F6F3] text-[#0B3B2E]"
            : "border-amber-200 bg-amber-50 text-amber-700"
          }`}>{comm.status}</span>
        </div>
        {comm.payoutDate && <div className="text-[10px] text-slate-400">Paid: {fmtDate(comm.payoutDate)}</div>}
      </div>
    </>
  );
}

// ── Modals / inputs below own their form state so keystrokes never re-render the page, table or detail panel. ──
// Submit handlers stay in the page (they own the in-flight guards); each modal hands its current form up on submit.

function CancelDealModal({ deal, actionKey, onClose, onConfirm }) {
  const T = useTerms("saleDeal", "saleListing", "saleBuyer");
  const [cancelReason,  setCancelReason]  = useState("");
  const [depositAction, setDepositAction] = useState("void");
  return (
    <Modal
      title={`Cancel ${T.saleDeal} — ${deal.dealNumber}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Back</button>
          <button type="button" onClick={() => onConfirm({ cancelReason, depositAction })} disabled={!!actionKey} className="bg-rose-700 px-4 py-1.5 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-60">
            {actionKey ? "Cancelling…" : `Cancel ${T.saleDeal}`}
          </button>
        </>
      }
    >
      <div className="mb-3 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
        Cancelling will revert the {T.saleListing.toLowerCase()} to <strong>Available</strong> and cancel any pending commissions.
      </div>
      <div className="mb-3 border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
        <div className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Deposit Payments</div>
        <label className="mb-1.5 flex cursor-pointer items-center gap-2">
          <input type="radio" name="depositAction" value="void" checked={depositAction === "void"} onChange={() => setDepositAction("void")} className="accent-[#0B3B2E]" />
          <span className="font-semibold text-slate-700">Void deposits first</span>
          <span className="text-slate-400">(go to Payments tab and void each deposit — for refunds)</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="radio" name="depositAction" value="forfeit" checked={depositAction === "forfeit"} onChange={() => setDepositAction("forfeit")} className="accent-rose-600" />
          <span className="font-semibold text-rose-700">Forfeit deposits as income</span>
          <span className="text-slate-400">(non-refundable — posts Dr Buyer Deposit Held / Cr Forfeited Income)</span>
        </label>
      </div>
      <label className={labelClass}>Reason for Cancellation</label>
      <textarea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={`Optional — e.g. ${T.saleBuyer.toLowerCase()} withdrew, financing fell through…`} className="w-full border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-rose-500 focus:ring-1 focus:ring-rose-500/20" />
    </Modal>
  );
}

function CloseDealModal({ deal, cashbookOptions, actionKey, onClose, onConfirm }) {
  const T = useTerms("saleDeal");
  const [closeForm, setCloseForm] = useState(blankCloseForm);
  return (
    <Modal
      title={`Close ${T.saleDeal} — ${deal.dealNumber}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onConfirm(closeForm)} disabled={!!actionKey} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            <FaCheck className="inline mr-1 text-[9px]" />{actionKey ? "Closing…" : "Confirm Close"}
          </button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className={labelClass}>Actual Closing Date</label>
          <input type="date" value={closeForm.actualClosingDate} onChange={(e) => setCloseForm((p) => ({ ...p, actualClosingDate: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Title Transfer Date</label>
          <input type="date" value={closeForm.titleTransferDate} onChange={(e) => setCloseForm((p) => ({ ...p, titleTransferDate: e.target.value }))} className={inputClass} />
        </div>
        <div className="md:col-span-2">
          <label className={labelClass}>Handover Notes</label>
          <textarea rows={2} value={closeForm.handoverNotes} onChange={(e) => setCloseForm((p) => ({ ...p, handoverNotes: e.target.value }))} className={textareaClass} />
        </div>
        <div className="md:col-span-2 border-t border-slate-100 pt-3">
          <div className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Stamp Duty / Transfer Costs (Optional)</div>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className={labelClass}>Amount (KES)</label>
              <CurrencyInput value={closeForm.stampDutyAmount} onChange={(e) => setCloseForm((p) => ({ ...p, stampDutyAmount: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="0.00 — leave blank if none" />
            </div>
            <div>
              <AppSelect
                label="Paid From (Cashbook)"
                value={closeForm.stampDutyCashbook}
                onChange={(v) => setCloseForm((p) => ({ ...p, stampDutyCashbook: v ?? "" }))}
                options={cashbookOptions}
                placeholder="— Fallback if blank —"
                clearable
                searchable
                size="sm"
              />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function RecordPaymentModal({ deal, saving, cashbookOptions, useAdvocates, advocateFormOptions, onClose, onSubmit }) {
  const [payForm, setPayForm] = useState(blankPayForm);

  // Re-fetched fresh (rather than trusting whatever shape `deal` arrived in — a list row has
  // additionalCharges but not chargesPaid, the detail panel's selection may have neither yet) so the
  // allocation table below is always accurate regardless of how this modal was opened.
  const { data: freshDeal } = useQuery({
    queryKey: ["sale-deal-detail-for-payment", deal._id],
    queryFn: () => saleApi.getDeal(deal._id),
    staleTime: 0,
  });
  const hasCharges = (freshDeal?.additionalCharges ?? deal.additionalCharges ?? []).length > 0;

  // One row per obligation this deal actually has — purchase price always first, same order a buyer
  // statement will later show. `remaining` only reflects reality once freshDeal has loaded; until
  // then it falls back to the deal's own totals (close enough for the brief moment before the fetch
  // resolves, and never used for the actual overpayment gate — the backend is the real one).
  const obligations = useMemo(
    () => buildChargeObligations(freshDeal || deal, dealBalance(freshDeal || deal)),
    [freshDeal, deal]
  );

  const distribute = (amount) => distributeAmount(amount, obligations);
  // Always kept current (not gated on hasCharges) so a plain deal's overpayment is caught here too —
  // buildChargeObligations always has at least the purchase_price row, and distributeAmount always
  // appends an "unapplied" row once the amount exceeds every obligation.
  const setAmount = (v) => setPayForm((f) => ({ ...f, amount: v, allocations: distribute(v) }));
  const { allocatedTotal, allocationMismatch: rawMismatch } = computeAllocationState(payForm.amount, payForm.allocations, obligations);
  const allocationRows = payForm.allocations.length ? payForm.allocations : distribute(payForm.amount);
  const hasOverflow = allocationRows.some((a) => a.chargeType === "unapplied" && Number(a.amount) > 0.009);
  // An explicit allocations array is only actually needed (and only shown) when there's something to
  // split — real additional charges, or a genuine overpayment overflowing into "unapplied" credit.
  // Every ordinary payment on a plain deal keeps posting with no allocations field at all, byte-identical
  // to before this feature existed.
  const needsAllocations = hasCharges || hasOverflow;
  const allocationMismatch = needsAllocations && rawMismatch;

  const handleSubmit = (print) => {
    if (allocationMismatch) {
      toast.error(`Allocations (${fmtKES(allocatedTotal)}) must add up to the payment amount (${fmtKES(payForm.amount)})`);
      return;
    }
    // The backend treats an ABSENT `allocations` key as "the whole amount is the purchase price,
    // reject anything beyond the balance" — an empty array is a different, invalid thing to it
    // (sanitizePaymentAllocations rejects an empty list). So the key must be genuinely omitted, not
    // just emptied, whenever there's nothing to explicitly split.
    const { allocations: _ignored, ...rest } = payForm;
    onSubmit(needsAllocations ? { ...rest, allocations: allocationRows } : rest, print);
  };

  return (
    <Modal
      title={`Record Payment — ${deal.dealNumber}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => handleSubmit(false)} disabled={saving} className="border border-[#B7C9C0] bg-white px-4 py-1.5 text-xs font-black text-[#0B3B2E] hover:bg-[#F1F6F3] disabled:opacity-60">
            {saving ? "Saving…" : "Record Only"}
          </button>
          <button type="button" onClick={() => handleSubmit(true)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Record & Print Receipt"}
          </button>
        </>
      }
    >
      {/* Balance summary */}
      <div className="mb-3 grid grid-cols-3 border border-slate-200">
        <div className="border-r border-slate-200 px-3 py-2 text-center text-[10px]">
          <div className="font-black uppercase tracking-wide text-slate-400">Agreed</div>
          <div className="mt-0.5 font-black text-slate-800">{fmtKES(deal.agreedPrice)}</div>
        </div>
        <div className="border-r border-slate-200 px-3 py-2 text-center text-[10px]">
          <div className="font-black uppercase tracking-wide text-slate-400">Paid</div>
          <div className="mt-0.5 font-black text-emerald-700">{fmtKES(deal.totalPaid || 0)}</div>
        </div>
        <div className="px-3 py-2 text-center text-[10px]">
          <div className="font-black uppercase tracking-wide text-slate-400">Balance</div>
          <div className="mt-0.5 font-black text-rose-700">{fmtKES(dealBalance(deal))}</div>
        </div>
      </div>
      {/* Progress bar */}
      <div className="mb-3">
        {(() => {
          const pct = deal.agreedPrice > 0 ? Math.min(100, Math.round(((deal.totalPaid || 0) / deal.agreedPrice) * 100)) : 0;
          return (
            <>
              <div className="mb-1 flex justify-between text-[9px] text-slate-400"><span>Payment Progress</span><span>{pct}% paid</span></div>
              <div className="h-1.5 w-full overflow-hidden bg-slate-200"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
            </>
          );
        })()}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <AppSelect label="Payment Type" value={payForm.paymentType} onChange={(v) => setPayForm((f) => ({ ...f, paymentType: v ?? "" }))} options={PAYMENT_TYPE_OPTIONS} size="sm" />
        </div>
        <div>
          <AppSelect label="Method" value={payForm.paymentMethod} onChange={(v) => setPayForm((f) => ({ ...f, paymentMethod: v ?? "" }))} options={PAYMENT_METHOD_OPTIONS} size="sm" />
        </div>
        <div>
          <label className={labelClass}>Amount (KES)</label>
          <CurrencyInput value={payForm.amount} onChange={(e) => setAmount(e.target.value)} inputClassName={inputClass} prefix="" placeholder="e.g. 500,000" />
        </div>
        <div>
          <label className={labelClass}>Payment Date</label>
          <input type="date" value={payForm.paymentDate} onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))} className={inputClass} />
        </div>
        {needsAllocations && (
          <PaymentAllocationFields
            obligations={obligations}
            amount={payForm.amount}
            allocations={payForm.allocations}
            onChange={(rows) => setPayForm((f) => ({ ...f, allocations: rows }))}
            inputClass={inputClass}
          />
        )}
        {useAdvocates && (
          <div className="md:col-span-2 grid grid-cols-2 gap-2">
            <div>
              <AppSelect
                label="Collected"
                value={payForm.collectionMethod}
                onChange={(v) => setPayForm((f) => ({ ...f, collectionMethod: v ?? "direct", advocate: v === "advocate_trust" ? f.advocate : "", cashbook: v === "advocate_trust" ? "" : f.cashbook }))}
                options={[{ value: "direct", label: "Direct to company" }, { value: "advocate_trust", label: "Via advocate trust account" }]}
                size="sm"
              />
            </div>
            {payForm.collectionMethod === "advocate_trust" && (
              <div>
                <AppSelect label="Advocate" required value={payForm.advocate} onChange={(v) => setPayForm((f) => ({ ...f, advocate: v ?? "" }))} options={advocateFormOptions} placeholder="Select advocate…" size="sm" searchable />
              </div>
            )}
          </div>
        )}
        {payForm.collectionMethod === "advocate_trust" && (
          <div className="md:col-span-2 -mt-2">
            <p className="text-[10px] text-slate-500">This money sits in the advocate's trust account until they remit it — record that remittance separately from Trust Remittances once it arrives.</p>
          </div>
        )}
        {payForm.collectionMethod !== "advocate_trust" && (
          <div className="md:col-span-2">
            <AppSelect
              label="Bank / Cashbook Account (GL Debit)"
              value={payForm.cashbook}
              onChange={(v) => setPayForm((f) => ({ ...f, cashbook: v ?? "" }))}
              options={cashbookOptions}
              placeholder="— Fallback receipts account if blank —"
              clearable
              searchable
              size="sm"
            />
          </div>
        )}
        <div className="md:col-span-2">
          <label className={labelClass}>
            {payForm.paymentMethod === "mpesa" ? "M-Pesa Code" : payForm.paymentMethod === "cheque" ? "Cheque No." : payForm.paymentMethod === "bank_transfer" ? "EFT / Ref No." : "Reference"}
            {REFERENCE_REQUIRED_METHODS.includes(payForm.paymentMethod) && <Required />}
          </label>
          <input
            type="text"
            value={payForm.reference}
            onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))}
            className={`${inputClass} font-mono ${REFERENCE_REQUIRED_METHODS.includes(payForm.paymentMethod) ? "border-amber-300 bg-amber-50 focus:border-amber-500" : ""}`}
            placeholder={payForm.paymentMethod === "mpesa" ? "e.g. QJ1X23ABC4D" : payForm.paymentMethod === "bank_transfer" ? "e.g. RTGS/001/2026" : payForm.paymentMethod === "cheque" ? "e.g. 000123" : "Optional…"}
          />
          {REFERENCE_REQUIRED_METHODS.includes(payForm.paymentMethod) && (
            <div className="mt-1 text-[10px] font-semibold text-amber-600">Required for {fmtLabel(payForm.paymentMethod)} — used for reconciliation</div>
          )}
        </div>
        <div className="md:col-span-2">
          <label className={labelClass}>Notes</label>
          <textarea rows={2} value={payForm.notes} onChange={(e) => setPayForm((f) => ({ ...f, notes: e.target.value }))} className={textareaClass} />
        </div>
      </div>
    </Modal>
  );
}

function LegalStatusModal({ deal, saving, onClose, onSubmit }) {
  const [form, setForm] = useState({
    status: deal.legalStatus?.status || "not_prepared",
    documentReference: deal.legalStatus?.documentReference || "",
    lawFirm: deal.legalStatus?.lawFirm || "",
  });
  return (
    <Modal
      title={`Legal Status — ${deal.dealNumber}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSubmit(form)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Update Status"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[11px] text-slate-500">
          Set this only when officially confirmed by the company's own appointed lawyers — never just
          because an offer was accepted, a deposit was received, or a document was uploaded.
        </p>
        <AppSelect label="Status" value={form.status} onChange={(v) => setForm((f) => ({ ...f, status: v ?? "not_prepared" }))} options={LEGAL_STATUSES} size="sm" />
        <div>
          <label className={labelClass}>Document Reference</label>
          <input type="text" value={form.documentReference} onChange={(e) => setForm((f) => ({ ...f, documentReference: e.target.value }))} className={inputClass} placeholder="e.g. agreement file / registry ref" />
        </div>
        <div>
          <label className={labelClass}>Law Firm</label>
          <input type="text" value={form.lawFirm} onChange={(e) => setForm((f) => ({ ...f, lawFirm: e.target.value }))} className={inputClass} placeholder="Responsible law firm" />
        </div>
      </div>
    </Modal>
  );
}

const STATEMENT_LINE_LABEL = {
  purchase_price_accrual: "Purchase Price",
  charge_accrual: "Charge",
  payment_allocation: "Payment",
};

function BuyerStatementModal({ deal, onClose }) {
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const [periodStart, setPeriodStart] = useState(() => (deal.dealDate ? new Date(deal.dealDate).toISOString().slice(0, 10) : todayISO()));
  const [periodEnd, setPeriodEnd] = useState(todayISO());
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Step 6.5's "downloadable as PDF or Excel" requirement — same printTabularList/exportToExcel engine
  // already used for the Owner Statement, with the debit/credit sense matching SaleBuyerStatementLine's
  // own convention (debit = obligation accrued, credit = a payment).
  const statementColumns = [
    { label: "Date", value: (r) => fmtDate(r.transactionDate) },
    { label: "Type", value: (r) => STATEMENT_LINE_LABEL[r.category] || r.category },
    { label: "Description", value: (r) => r.description },
    { label: "Debit (KES)", align: "right", value: (r) => (r.direction === "debit" ? money(r.amount) : "") },
    { label: "Credit (KES)", align: "right", value: (r) => (r.direction === "credit" ? money(r.amount) : "") },
    { label: "Balance (KES)", align: "right", value: (r) => money(r.runningBalance) },
  ];

  const handlePrint = () => {
    if (!statement) return;
    printNow({
      title: `Buyer Statement — ${statement.statementNumber}`,
      subtitle: `${statement.buyer?.fullName || ""} · ${shortDate(statement.periodStart)} to ${shortDate(statement.periodEnd)}`,
      company: currentCompany,
      summaryItems: [
        ["Total Obligation", money(statement.totalObligation)],
        ["Total Paid", money(statement.totalPaid)],
        ["Balance Owed", money(statement.netBalance)],
      ],
      columns: statementColumns,
      rows: statement.lines || [],
      totalsRow: ["", "", "BALANCE OWED", "", "", money(statement.netBalance)],
    });
  };

  const handleExport = async () => {
    if (!statement) return;
    setExporting(true);
    await exportToExcel(statementColumns, statement.lines || [], `buyer-statement-${statement.statementNumber}`);
    setExporting(false);
  };

  const generate = async () => {
    setLoading(true);
    try {
      const data = await saleApi.createBuyerStatementDraft({ deal: deal._id, periodStart, periodEnd });
      const full = await saleApi.getBuyerStatement(data._id);
      setStatement(full);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to generate statement");
    } finally {
      setLoading(false);
    }
  };

  const approve = async () => {
    if (!statement) return;
    setBusy(true);
    try {
      await saleApi.approveBuyerStatement(statement._id);
      const full = await saleApi.getBuyerStatement(statement._id);
      setStatement(full);
      toast.success("Statement approved");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to approve");
    } finally {
      setBusy(false);
    }
  };

  const reverse = async () => {
    if (!statement) return;
    setBusy(true);
    try {
      await saleApi.reverseBuyerStatementApproval(statement._id);
      const full = await saleApi.getBuyerStatement(statement._id);
      setStatement(full);
      toast.success("Statement reverted to draft");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to reverse");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Buyer Statement of Account — ${deal.dealNumber}`}
      wide
      onClose={onClose}
      footer={
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-2">
            {statement?.status === "draft" && (
              <button type="button" onClick={approve} disabled={busy} className="border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60">
                Approve
              </button>
            )}
            {statement?.status === "approved" && (
              <button type="button" onClick={reverse} disabled={busy} className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-60">
                Reverse to Draft
              </button>
            )}
            {statement && (
              <>
                <button type="button" onClick={handlePrint} className="border border-[#B7C9C0] bg-white px-3 py-1.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
                  Print / PDF
                </button>
                <button type="button" onClick={handleExport} disabled={exporting} className="border border-[#B7C9C0] bg-white px-3 py-1.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3] disabled:opacity-60">
                  {exporting ? "Exporting…" : "Export Excel"}
                </button>
              </>
            )}
          </div>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Close</button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className={labelClass}>Period From</label>
            <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Period To</label>
            <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className={inputClass} />
          </div>
          <button type="button" onClick={generate} disabled={loading || statement?.status === "approved"} className="h-7 border border-[#B7C9C0] bg-[#F1F6F3] px-3 text-xs font-bold text-[#0B3B2E] hover:bg-[#B7C9C0]/40 disabled:opacity-60">
            {loading ? "Generating…" : statement ? "Regenerate Draft" : "Generate"}
          </button>
          {statement?.status === "approved" && <span className="text-[10px] text-slate-400">Approved statements are frozen — reverse to draft to regenerate.</span>}
        </div>

        {statement && (
          <>
            <div className="grid grid-cols-4 gap-2 border border-slate-200 bg-slate-50 p-2 text-center text-[10px]">
              <div>
                <div className="font-black uppercase tracking-wide text-slate-400">Status</div>
                <span className={`mt-0.5 inline-block border px-1.5 py-0.5 text-[9px] font-bold uppercase ${statement.status === "approved" ? "border-emerald-200 bg-emerald-100 text-emerald-700" : "border-slate-200 bg-white text-slate-500"}`}>{statement.status}</span>
              </div>
              <div>
                <div className="font-black uppercase tracking-wide text-slate-400">Total Obligation</div>
                <div className="font-black text-slate-800">{fmtKES(statement.totalObligation)}</div>
              </div>
              <div>
                <div className="font-black uppercase tracking-wide text-slate-400">Total Paid</div>
                <div className="font-black text-emerald-700">{fmtKES(statement.totalPaid)}</div>
              </div>
              <div>
                <div className="font-black uppercase tracking-wide text-slate-400">Balance Owed</div>
                <div className="font-black text-rose-700">{fmtKES(statement.netBalance)}</div>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto border border-slate-200">
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 bg-slate-50 text-[9px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-2 py-1.5 text-left">Date</th>
                    <th className="px-2 py-1.5 text-left">Description</th>
                    <th className="px-2 py-1.5 text-right">Debit</th>
                    <th className="px-2 py-1.5 text-right">Credit</th>
                    <th className="px-2 py-1.5 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(statement.lines || []).map((l) => (
                    <tr key={l._id}>
                      <td className="px-2 py-1.5 text-slate-500">{fmtDate(l.transactionDate)}</td>
                      <td className="px-2 py-1.5 text-slate-700">
                        <span className="mr-1 border border-slate-200 bg-slate-50 px-1 py-0 text-[8px] font-bold uppercase text-slate-400">{STATEMENT_LINE_LABEL[l.category] || l.category}</span>
                        {l.description}
                      </td>
                      <td className="px-2 py-1.5 text-right font-bold text-slate-800">{l.direction === "debit" ? fmtKES(l.amount) : "—"}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-emerald-700">{l.direction === "credit" ? fmtKES(l.amount) : "—"}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-slate-900">{fmtKES(l.runningBalance)}</td>
                    </tr>
                  ))}
                  {(statement.lines || []).length === 0 && (
                    <tr><td colSpan={5} className="px-2 py-4 text-center text-slate-400">No activity in this period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function ScheduleBuilderModal({ initialItems, agreedPrice, saving, onClose, onSave }) {
  const [scheduleItems, setScheduleItems] = useState(initialItems);
  return (
    <Modal
      title="Payment Schedule"
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSave(scheduleItems)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Save Schedule"}
          </button>
        </>
      }
    >
      <ScheduleRowsEditor items={scheduleItems} setItems={setScheduleItems} agreedPrice={agreedPrice} />
    </Modal>
  );
}

const fmtEmailDate = (d) => d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "";

function DealEmailModal({ target, company, sending, onSend, onClose }) {
  const T = useTerms("saleDeal", "saleBuyer");
  const [emailForm, setEmailForm] = useState(() => ({ subject: `Re: ${T.saleDeal} ${target.dealNumber}`, body: `Dear ${target.buyer?.fullName || "Client"},\n\n` }));
  const vars = useMemo(() => ({
    buyerName:           target.buyer?.fullName       || "",
    buyerNumber:         target.buyer?.buyerNumber    || "",
    phone:               target.buyer?.phone          || "",
    email:               target.buyer?.email          || "",
    dealNumber:          target.dealNumber            || "",
    dealStatus:          target.status                || "",
    salePrice:           target.agreedPrice != null   ? Number(target.agreedPrice).toLocaleString() : "",
    dealDate:            fmtEmailDate(target.dealDate),
    expectedClosingDate: fmtEmailDate(target.expectedClosingDate),
    actualClosingDate:   fmtEmailDate(target.actualClosingDate),
    titleTransferDate:   fmtEmailDate(target.titleTransferDate),
    stampDuty:           target.stampDutyAmount ? Number(target.stampDutyAmount).toLocaleString() : "",
    listingTitle:        target.listing?.title        || "",
    listingNumber:       target.listing?.listingNumber|| "",
    propertyType:        target.listing?.propertyType || "",
    propertyLocation:    target.listing?.location     || "",
    propertyTown:        target.listing?.town         || "",
    propertyCounty:      target.listing?.county       || "",
    propertySize:        target.listing?.size != null ? `${target.listing.size} ${target.listing.sizeUnit || ""}`.trim() : "",
    askingPrice:         target.listing?.askingPrice != null ? Number(target.listing.askingPrice).toLocaleString() : "",
    agentName:           target.agent?.fullName       || "",
    companyName:         company?.companyName || company?.name || "",
  }), [target, company]);
  return (
    <SaleEmailModal
      title={`Email ${T.saleBuyer}`}
      subtitle={`To: ${target.buyer?.email} · ${target.dealNumber}`}
      emailForm={emailForm}
      setEmailForm={setEmailForm}
      sending={sending}
      onSend={() => onSend(emailForm)}
      onClose={onClose}
      context="deal"
      vars={vars}
    />
  );
}

function DealDocUpload({ dealId }) {
  const queryClient = useQueryClient();
  const [docLabel,     setDocLabel]     = useState("");
  const [docFile,      setDocFile]      = useState(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const docFileRef = React.useRef(null);

  const handleUploadDoc = async (e) => {
    e.preventDefault();
    if (!docFile) return toast.warning("Select a file to upload");
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append("document", docFile);
      if (docLabel) fd.append("label", docLabel);
      await saleApi.uploadDealDocument(dealId, fd);
      queryClient.invalidateQueries({ queryKey: ["deal-detail-docs", dealId] });
      setDocLabel("");
      setDocFile(null);
      if (docFileRef.current) docFileRef.current.value = "";
      toast.success("Document uploaded");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Upload failed");
    } finally {
      setUploadingDoc(false);
    }
  };

  return (
    <form onSubmit={handleUploadDoc} className="flex flex-col gap-1.5 pt-1 border-t border-slate-100 mt-1">
      <input
        type="text"
        placeholder="Label (e.g. SPA, Title Deed…)"
        value={docLabel}
        onChange={(e) => setDocLabel(e.target.value)}
        className="h-7 w-full border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
      />
      <div className="flex gap-1.5">
        <input
          ref={docFileRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          onChange={(e) => setDocFile(e.target.files[0] || null)}
          className="flex-1 text-[10px] text-slate-600 file:mr-2 file:border-0 file:bg-[#F1F6F3] file:px-2 file:py-0.5 file:text-[10px] file:font-bold file:text-[#0B3B2E]"
        />
        <button type="submit" disabled={uploadingDoc || !docFile} className="flex-shrink-0 inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3] disabled:opacity-50">
          <FaUpload size={8} />{uploadingDoc ? "…" : "Upload"}
        </button>
      </div>
    </form>
  );
}

const SaleDeals = () => {
  const T = useTerms("saleDeal", "saleDeals", "saleListing", "saleListings", "saleBuyer", "saleBuyers", "saleAgent", "saleAgents", "saleAdvocate");
  const confirm        = useConfirm();
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);

  const [saving,         setSaving]         = useState(false);
  const [actionKey,      setActionKey]      = useState("");
  const [dealModal,      setDealModal]      = useState(null);   // { editingId, initial } while the deal form is open
  const [closingDeal,    setClosingDeal]    = useState(null);
  const [cancellingDeal, setCancellingDeal] = useState(null);
  const [search,         setSearch]         = useTabState("/sale/deals:search", "");
  const [appliedSearch,  setAppliedSearch]  = useTabState("/sale/deals:appliedSearch", "");
  const [statusFilter,   setStatusFilter]   = useTabState("/sale/deals:statusFilter", "");
  const [agentFilt,      setAgentFilt]      = useTabState("/sale/deals:agentFilt", "");
  const [buyerFilt,      setBuyerFilt]      = useTabState("/sale/deals:buyerFilt", "");
  const [listingFilt,    setListingFilt]    = useTabState("/sale/deals:listingFilt", "");
  const [dateFrom,       setDateFrom]       = useTabState("/sale/deals:dateFrom", "");
  const [dateTo,         setDateTo]         = useTabState("/sale/deals:dateTo", "");
  const [page,           setPage]           = useTabState("/sale/deals:page", 1);
  const [pageSize,       setPageSize]       = useTabState("/sale/deals:pageSize", PAGE_SIZE);

  const [payingDeal,     setPayingDeal]     = useState(null);
  const [confirmingDeal, setConfirmingDeal] = useState(null); // deposit-only: "Confirm deposit" from the row
  const [legalStatusDeal, setLegalStatusDeal] = useState(null);
  const [savingLegalStatus, setSavingLegalStatus] = useState(false);
  const [buyerStatementDeal, setBuyerStatementDeal] = useState(null);
  const [payingSave,     setPayingSave]     = useState(false);
  const [selected,       setSelected]       = useTabState("/sale/deals:selected", null);
  const [smsTarget,      setSmsTarget]      = useState(null);
  const [smsSending,     setSmsSending]     = useState(false);
  const [emailTarget,    setEmailTarget]    = useState(null);
  const [emailSending,   setEmailSending]   = useState(false);

  const [scheduleInitial,     setScheduleInitial]     = useState(null);   // initial installment rows while the builder is open
  const [scheduleSaving,      setScheduleSaving]      = useState(false);
  const [linkingInstallment,  setLinkingInstallment]  = useState(null);
  const [linkingPaymentId,    setLinkingPaymentId]    = useState("");

  const biz = currentCompany?._id;
  const { saleSettings, advocateFormOptions } = useSaleFormOptions(biz);
  const usesAdvocates = !!saleSettings?.useAdvocates;
  const dealCols = useMemo(() => dealTableCols(T, usesAdvocates), [T, usesAdvocates]);
  const renderRow = useCallback((row) => renderDealRow(row, usesAdvocates), [usesAdvocates]);

  const { data: dealsData, isLoading: loading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-deals", biz, appliedSearch, statusFilter, agentFilt, buyerFilt, listingFilt, dateFrom, dateTo, page, pageSize],
    queryFn:  () => saleApi.listDeals({ business: biz, search: appliedSearch, status: statusFilter, agentId: agentFilt, buyerId: buyerFilt, listingId: listingFilt, dateFrom, dateTo, page, limit: pageSize }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  const { data: listingsData } = useQuery({
    queryKey: ["sale-listings-ref", biz],
    queryFn:  () => saleApi.listListings({ business: biz, limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });
  const { data: buyersData } = useQuery({
    queryKey: ["sale-buyers-ref", biz],
    queryFn:  () => saleApi.listBuyers({ business: biz, limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });
  const { data: agentsData } = useQuery({
    queryKey: ["sale-agents-ref", biz, "active"],
    queryFn:  () => saleApi.listAgents({ business: biz, status: "active", limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });

  const { data: cashbookAccounts = [] } = useQuery({
    queryKey: ["sale-cashbook-accounts", biz],
    queryFn:  () => saleApi.listCashbookAccounts({ business: biz }),
    enabled:  !!biz,
    staleTime: 10 * 60_000,
  });

  // Per-deal panels: no placeholderData, so picking another deal never shows the previous deal's figures.
  const { data: dealPmtsData, isLoading: loadingDealPmts } = useQuery({
    queryKey: ["deal-detail-payments", selected?._id],
    queryFn:  () => saleApi.listPayments({ deal: selected._id, limit: 200 }),
    enabled:  !!selected?._id && !isDepositOnly(selected),
    staleTime: 30_000,
  });
  const { data: dealInvoicesData, isLoading: loadingDealInvoices } = useQuery({
    queryKey: ["deal-detail-invoices", selected?._id],
    queryFn:  () => saleApi.listInvoices({ deal: selected._id, limit: 200 }),
    enabled:  !!selected?._id && !isDepositOnly(selected),
    staleTime: 30_000,
  });
  const { data: dealCommData } = useQuery({
    queryKey: ["deal-detail-commission", selected?._id],
    queryFn:  () => saleApi.listCommissions({ business: biz, deal: selected._id }),
    enabled:  !!selected?._id,
    staleTime: 30_000,
  });

  const selectedDepositOnly = isDepositOnly(selected);
  const { data: dealScheduleData } = useQuery({
    queryKey: ["deal-detail-schedule", selected?._id],
    queryFn:  () => saleApi.listSchedule({ dealId: selected._id }),
    enabled:  !!selected?._id && !selectedDepositOnly,
    staleTime: 30_000,
  });
  // Deposit-only: the deal's agency commission (owed by the programme) for its collection status
  const { data: dealOwnerCommData } = useQuery({
    queryKey: ["deal-detail-owner-commission", selected?._id],
    queryFn:  () => saleApi.listOwnerCommissions({ business: biz, dealId: selected._id, limit: 1 }),
    enabled:  !!selected?._id && selectedDepositOnly,
    staleTime: 30_000,
  });

  const { data: dealDetail } = useQuery({
    queryKey: ["deal-detail-docs", selected?._id],
    queryFn:  () => saleApi.getDeal(selected._id, { business: biz }),
    enabled:  !!selected?._id,
    staleTime: 30_000,
  });

  const deals      = useMemo(() => dealsData?.data ?? [], [dealsData]);
  const total      = dealsData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const listings   = useMemo(() => listingsData?.data ?? [], [listingsData]);
  const buyers     = useMemo(() => buyersData?.data   ?? [], [buyersData]);
  const agents     = useMemo(() => agentsData?.data   ?? [], [agentsData]);

  const cashbookOptions     = useMemo(() => cashbookAccounts.map((a) => ({ value: a._id, label: `${a.code ? `${a.code} — ` : ""}${a.name}` })), [cashbookAccounts]);
  const buyerOptions        = useMemo(() => buyers.map((b)  => ({ value: b._id, label: `${b.fullName} (${b.buyerNumber})` })), [buyers]);
  const agentFilterOptions  = useMemo(() => agents.map((a)  => ({ value: a._id, label: `${a.fullName}${a.agentNumber ? ` (${a.agentNumber})` : ""}` })), [agents]);
  const agentFormOptions    = useMemo(() => agents.map((a)  => ({ value: a._id, label: `${a.fullName} (${a.agentNumber})` })), [agents]);
  const listingFilterOptions= useMemo(() => listings.map((l) => ({ value: l._id, label: `${l.listingNumber} — ${l.title}` })), [listings]);
  // agent / advocate = the listing's effective ones (its own, else its project's); askingPrice prefills the price
  const listingFormOptions  = useMemo(() => listings.filter((l) => ["available", "reserved", "under_contract"].includes(l.status)).map((l) => ({
    value: l._id, label: `${l.listingNumber} — ${l.title}`,
    agent: l.effectiveAgent?._id ?? l.assignedAgent?._id ?? l.assignedAgent ?? null,
    advocate: l.effectiveAdvocate?._id ?? null,
    project: l.project?._id ?? l.project ?? null,
    askingPrice: l.askingPrice ?? null,
    size: l.grossArea ?? l.size ?? null,
    monthlyServiceCharge: l.monthlyServiceCharge ?? null,
  })), [listings]);

  const dealPmts    = useMemo(() => (dealPmtsData?.data ?? []).filter((p) => p.status === "paid"), [dealPmtsData]);
  const dealInvoices = dealInvoicesData?.data ?? [];
  const dealComm    = dealCommData?.data?.[0] ?? null;
  const dealOwnerComm = dealOwnerCommData?.data?.[0] ?? null;
  const dealSchedule= dealScheduleData?.data ?? [];
  const dealDocs    = dealDetail?.documents ?? [];

  // `selected` is only a click-time snapshot. Derive what the panel shows from the refetched list
  // (or the per-deal detail query when the deal drops out of the current filtered page) so paid/balance/status stay live.
  const liveSelected = useMemo(() => {
    if (!selected) return null;
    const row = deals.find((d) => d._id === selected._id);
    if (row) return row;
    return dealDetail?._id === selected._id ? { ...selected, ...dealDetail } : selected;
  }, [deals, dealDetail, selected]);

  const liveDepositOnly = isDepositOnly(liveSelected);

  const invalidate = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-deals", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-deals-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-commissions", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-funnel", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-all-schedule", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-schedule-summary", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
  ]), [queryClient, biz]);

  const invalidateDeal = (dealId) => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["deal-detail-docs", dealId] }),
    queryClient.invalidateQueries({ queryKey: ["deal-detail-payments", dealId] }),
    queryClient.invalidateQueries({ queryKey: ["deal-detail-invoices", dealId] }),
    queryClient.invalidateQueries({ queryKey: ["deal-detail-commission", dealId] }),
    queryClient.invalidateQueries({ queryKey: ["deal-detail-schedule", dealId] }),
    queryClient.invalidateQueries({ queryKey: ["deal-detail-owner-commission", dealId] }),
  ]);

  // A deposit confirmation/void can earn or un-earn the agency commission and close/reopen the deal
  const refreshDepositDeal = () => Promise.all([
    invalidate(),
    invalidateDeal(selected?._id),
    queryClient.invalidateQueries({ queryKey: ["sale-owner-commissions", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-projects", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-project", biz] }),
  ]);

  const openScheduleBuilder = () => {
    const existing = dealScheduleData?.data ?? [];
    if (existing.length > 0) {
      setScheduleInitial(existing.map((i) => ({
        dueDate:        i.dueDate ? new Date(i.dueDate).toISOString().slice(0, 10) : "",
        expectedAmount: String(i.expectedAmount),
        description:    i.description || "",
      })));
    } else {
      setScheduleInitial([{ dueDate: "", expectedAmount: "", description: "Deposit" }]);
    }
  };

  const handleSaveSchedule = async (scheduleItems) => {
    if (!selected) return;
    const items = scheduleItems.filter((i) => i.dueDate && Number(i.expectedAmount) > 0);
    if (items.length === 0) return toast.warning("Add at least one installment with a date and amount");
    setScheduleSaving(true);
    try {
      await saleApi.setSchedule({ dealId: selected._id, items });
      queryClient.invalidateQueries({ queryKey: ["deal-detail-schedule", selected._id] });
      setScheduleInitial(null);
      toast.success("Payment schedule saved");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save schedule");
    } finally {
      setScheduleSaving(false);
    }
  };

  const handleDeleteDoc = async (docId) => {
    if (!await confirm({ title: "Delete Document", message: "Remove this document?", confirmText: "Delete", isDangerous: true })) return;
    try {
      await saleApi.deleteDealDocument(selected._id, docId);
      queryClient.invalidateQueries({ queryKey: ["deal-detail-docs", selected._id] });
      toast.success("Document removed");
    } catch {
      toast.error("Delete failed");
    }
  };

  const handleLinkPayment = async (scheduleItemId, paymentId) => {
    if (linkingPaymentId) return;
    const dealId = selected?._id;
    setLinkingPaymentId(paymentId);
    try {
      await saleApi.linkPaymentToSchedule(scheduleItemId, { paymentId });
      queryClient.invalidateQueries({ queryKey: ["deal-detail-schedule", dealId] });
      setLinkingInstallment(null);
      toast.success("Payment linked to installment");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to link payment");
    } finally {
      setLinkingPaymentId("");
    }
  };

  const editingId = dealModal?.editingId || "";
  const openCreate = () => setDealModal({ editingId: "", initial: blankDealForm });
  const openEdit   = useCallback((row) => {
    setDealModal({
      editingId: row._id,
      initial: {
        listing: row.listing?._id || row.listing || "",
        buyer:   row.buyer?._id   || row.buyer   || "",
        agent:   row.agent?._id   || row.agent   || "",
        advocate: row.advocate?._id || row.advocate || "",
        agreedPrice:         row.agreedPrice || "",
        additionalCharges:   row.additionalCharges || [],
        paymentPlan:         row.paymentPlan || "installment",
        dealDate:            row.dealDate ? new Date(row.dealDate).toISOString().split("T")[0] : todayISO(),
        expectedClosingDate: row.expectedClosingDate ? new Date(row.expectedClosingDate).toISOString().split("T")[0] : "",
        notes:               row.notes || "",
        ...(isDepositOnly(row) && {
          collectionMode:     "deposit_only",
          depositPct:         row.depositPct ?? "",
          programmeReference: row.programmeReference || "",
          depositCompletedAt: row.depositCompletedAt || null,
        }),
      },
    });
  }, []);

  const handleSave = async (form) => {
    if (!form.listing) return toast.warning(`Select the ${T.saleListing.toLowerCase()}`);
    if (!form.buyer)   return toast.warning(`Select the ${T.saleBuyer.toLowerCase()}`);
    if (!form.agreedPrice || Number(form.agreedPrice) <= 0) return toast.warning("Valid agreed price required");
    setSaving(true);
    try {
      // depositMode/depositValue/installmentCount/frequency/firstInstallmentDate/scheduleRows only drive
      // the generator above — the deal itself never stores them; scheduleRows gets saved separately via
      // setSchedule, once the new deal's id exists to attach it to.
      const {
        commOverrideEnabled, commissionRateOverride, commissionTypeOverride, commissionAmountOverride,
        releaseScheduleOverrideEnabled, brokerCommissionTiersOverride, ownerCommissionTiersOverride,
        depositMode, depositValue, installmentCount, frequency, firstInstallmentDate, scheduleRows,
        ...baseForm
      } = form;
      const payload = { ...baseForm, business: biz, agreedPrice: Number(form.agreedPrice), agent: form.agent || undefined, advocate: form.advocate || undefined, expectedClosingDate: form.expectedClosingDate || undefined };
      if (!editingId && form.agent && commOverrideEnabled) {
        if (commissionRateOverride !== "") payload.commissionRateOverride = Number(commissionRateOverride);
        if (commissionTypeOverride !== "") payload.commissionTypeOverride = commissionTypeOverride;
        if (commissionAmountOverride !== "") payload.commissionAmountOverride = Number(commissionAmountOverride);
      }
      if (!editingId && releaseScheduleOverrideEnabled) {
        payload.brokerCommissionTiersOverride = brokerCommissionTiersOverride;
        payload.ownerCommissionTiersOverride = ownerCommissionTiersOverride;
      }
      if (editingId) {
        await saleApi.updateDeal(editingId, payload);
      } else {
        const newDeal = await saleApi.createDeal(payload);
        if (scheduleRows?.length) {
          try {
            await saleApi.setSchedule({ dealId: newDeal._id, items: scheduleRows });
          } catch (scheduleErr) {
            // The deal itself is already created successfully — a schedule mismatch shouldn't look like
            // the whole save failed. Open the existing schedule builder flow as the fallback.
            toast.warn(scheduleErr?.response?.data?.message || "Deal created, but the payment schedule couldn't be saved — set it up from the deal's Schedule tab.");
          }
        }
      }
      invalidate();
      if (editingId) invalidateDeal(editingId);
      setDealModal(null);
      toast.success(`${T.saleDeal} ${editingId ? "updated" : "created"}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save ${T.saleDeal.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  };

  const handleClose = async (closeForm) => {
    if (!closingDeal) return;
    setActionKey(`${closingDeal._id}:close`);
    try {
      const { stampDutyAmount, stampDutyCashbook, ...closeBase } = closeForm;
      const payload = { ...closeBase, business: biz };
      if (Number(stampDutyAmount) > 0) {
        payload.stampDutyAmount = Number(stampDutyAmount);
        if (stampDutyCashbook) payload.stampDutyCashbook = stampDutyCashbook;
      }
      await saleApi.closeDeal(closingDeal._id, payload);
      await Promise.all([invalidate(), invalidateDeal(closingDeal._id)]);
      setClosingDeal(null);
      toast.success(`${T.saleDeal} closed`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to close ${T.saleDeal.toLowerCase()}`);
    } finally {
      setActionKey("");
    }
  };

  const handleCancel = async ({ cancelReason, depositAction }) => {
    if (!cancellingDeal) return;
    setActionKey(`${cancellingDeal._id}:cancel`);
    try {
      await saleApi.cancelDeal(cancellingDeal._id, { cancellationReason: cancelReason, depositAction, business: biz });
      await Promise.all([invalidate(), invalidateDeal(cancellingDeal._id)]);
      setCancellingDeal(null);
      toast.success(`${T.saleDeal} cancelled`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to cancel ${T.saleDeal.toLowerCase()}`);
    } finally {
      setActionKey("");
    }
  };

  const handleDelete = useCallback(async (row) => {
    if (!await confirm({ title: `Delete ${T.saleDeal}`, message: `Permanently delete ${T.saleDeal.toLowerCase()} ${row.dealNumber}? All associated pending payments and commissions will also be removed.`, confirmText: "Delete", isDangerous: true })) return;
    setActionKey(`${row._id}:delete`);
    try {
      await saleApi.deleteDeal(row._id);
      setSelected((prev) => (prev?._id === row._id ? null : prev));
      queryClient.removeQueries({ queryKey: ["deal-detail-docs", row._id] });
      invalidate();
      toast.success(`${T.saleDeal} deleted`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to delete ${T.saleDeal.toLowerCase()}`);
    } finally {
      setActionKey("");
    }
  }, [confirm, queryClient, setSelected, invalidate, T.saleDeal]);

  const handleRecordPayment = async (payForm, print = true) => {
    if (!payingDeal) return;
    if (!payForm.amount || Number(payForm.amount) <= 0) return toast.warning("Valid amount required");
    if (payForm.collectionMethod === "advocate_trust" && !payForm.advocate) return toast.warning("Select which advocate collected this payment");
    if (REFERENCE_REQUIRED_METHODS.includes(payForm.paymentMethod) && !payForm.reference.trim()) {
      return toast.warning(`A reference number is required for ${fmtLabel(payForm.paymentMethod)} payments`);
    }
    setPayingSave(true);
    try {
      const { cashbook, ...payBase } = payForm;
      const payment = await saleApi.createPayment({
        ...payBase, deal: payingDeal._id, business: biz, amount: Number(payForm.amount),
        ...(cashbook && { cashbook }),
      });
      invalidate();
      invalidateDeal(payingDeal._id);
      queryClient.invalidateQueries({ queryKey: ["sale-payments", biz] });
      setPayingDeal(null);
      toast.success("Payment recorded");
      if (print) printSaleDocument((win) => printPaymentReceiptById(payment._id, { company: currentCompany, T, win }));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to record payment");
    } finally {
      setPayingSave(false);
    }
  };

  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const handleCreateInvoice = async (deal) => {
    if (!deal) return;
    setCreatingInvoice(true);
    try {
      const invoice = await saleApi.createInvoice({ deal: deal._id });
      invalidateDeal(deal._id);
      toast.success("Invoice generated");
      printSaleDocument((win) => printInvoice(currentCompany, invoice, T, win));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to generate invoice");
    } finally {
      setCreatingInvoice(false);
    }
  };

  const handleUpdateLegalStatus = async (form) => {
    if (!legalStatusDeal) return;
    setSavingLegalStatus(true);
    try {
      await saleApi.updateDealLegalStatus(legalStatusDeal._id, form);
      invalidate();
      invalidateDeal(legalStatusDeal._id);
      setLegalStatusDeal(null);
      toast.success("Legal status updated");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update legal status");
    } finally {
      setSavingLegalStatus(false);
    }
  };

  const handleSendSms = async (phone, body) => {
    if (!smsTarget) return;
    setSmsSending(true);
    try {
      await saleApi.sendDealSms(smsTarget._id, { phone, body });
      toast.success("SMS sent");
      setSmsTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send SMS");
    } finally {
      setSmsSending(false);
    }
  };

  const handleSendDealEmail = async (emailForm) => {
    if (!emailTarget?.buyer?.email) { toast.warn(`${T.saleBuyer} has no email address`); return; }
    if (!emailForm.subject.trim() || !emailForm.body.trim()) { toast.warn("Subject and message are required"); return; }
    setEmailSending(true);
    try {
      await saleApi.sendDealEmail(emailTarget._id, { to: emailTarget.buyer.email, ...emailForm });
      toast.success("Email sent");
      setEmailTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send email");
    } finally {
      setEmailSending(false);
    }
  };


  const applySearch = (e) => { e.preventDefault(); setAppliedSearch(search); setPage(1); };
  const resetFilters = () => { setSearch(""); setAppliedSearch(""); setStatusFilter(""); setAgentFilt(""); setBuyerFilt(""); setListingFilt(""); setDateFrom(""); setDateTo(""); setPage(1); };

  const buildReportFilters = () => ({
    business: biz, search: appliedSearch, status: statusFilter,
    agentId: agentFilt, buyerId: buyerFilt, listingId: listingFilt, dateFrom, dateTo,
  });
  const reportColumns = [
    { label: `${T.saleDeal} No.`, value: (r) => r.dealNumber },
    { label: "Property", value: (r) => r.listing?.title || "—" },
    { label: `${T.saleListing} No.`, value: (r) => r.listing?.listingNumber || "—" },
    { label: T.saleBuyer, value: (r) => r.buyer?.fullName || "—" },
    { label: `${T.saleBuyer} No.`, value: (r) => r.buyer?.buyerNumber || "—" },
    { label: T.saleAgent, value: (r) => r.agent?.fullName || "—" },
    ...(usesAdvocates ? [{ label: T.saleAdvocate, value: (r) => r.advocate?.fullName || "—" }] : []),
    { label: "Agreed Price (KES)", align: "right", value: (r) => money(r.agreedPrice) },
    { label: "Paid (KES)", align: "right", value: (r) => money(r.totalPaid || 0) },
    { label: "Balance (KES)", align: "right", value: (r) => money(dealBalance(r)) },
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && `Status: ${statusFilter.charAt(0).toUpperCase()}${statusFilter.slice(1)}`,
      agentFilt && agentFilterOptions.find((o) => o.value === agentFilt)?.label,
      buyerFilt && buyerOptions.find((o) => o.value === buyerFilt)?.label,
      listingFilt && listingFilterOptions.find((o) => o.value === listingFilt)?.label,
      (dateFrom || dateTo) && `${dateFrom ? fmtDate(dateFrom) : "…"} – ${dateTo ? fmtDate(dateTo) : "…"}`,
      appliedSearch && `Search: ${appliedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listDeals, buildReportFilters()), ({ rows }) => ({
      title: `${T.saleDeals}`,
      subtitle: described.join(" · ") || `All ${T.saleDeals.toLowerCase()}`,
      company: currentCompany,
      columns: reportColumns,
      rows,
      totalsRow: ["TOTAL", "", "", "", "", "", money(rows.reduce((s, r) => s + Number(r.agreedPrice || 0), 0)), money(rows.reduce((s, r) => s + Number(r.totalPaid || 0), 0)), money(rows.reduce((s, r) => s + Number(dealBalance(r) || 0), 0)), ""],
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listDeals, buildReportFilters()), ({ rows }) => ({
      filename: "deals",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  const handleRowClick       = useCallback((row) => setSelected((prev) => prev?._id === row._id ? null : row), [setSelected]);
  const handlePrintSummary   = useCallback((e) => {
    const id = e.currentTarget.dataset.id;
    printSaleDocument((win) => printDealSummaryById(id, { company: currentCompany, T, win }));
  }, [currentCompany, T]);
  const handlePrintStatement = useCallback((e) => {
    const id = e.currentTarget.dataset.id;
    printSaleDocument((win) => printDealStatementById(id, { company: currentCompany, T, win }));
  }, [currentCompany, T]);
  // Formal, court-presentable Sale Agreement (legalDocKit.js) — distinct from "Print Agreement Cover"
  // above, which is just an internal summary cover sheet (SaleDealSummary.jsx's old printKitCore style).
  const handlePrintSaleAgreement = useCallback((e) => {
    const id = e.currentTarget.dataset.id;
    printSaleDocument(async (win) => {
      const deal = await saleApi.getDeal(id);
      const co = currentCompany || {};
      const buyer = deal.buyer || {};
      const listing = deal.listing || {};
      const agent = deal.agent || null;
      const purchasePrice = Number(deal.agreedPrice || 0);
      const charges = Array.isArray(deal.additionalCharges) ? deal.additionalCharges : [];
      const totalPayable = purchasePrice + charges.reduce((sum, c) => sum + Number(c.amount || 0), 0);

      const tpl = saleSettings?.saleAgreementTemplate || {};
      const vars = {
        buyerName: buyer.fullName || T.saleBuyer, companyName: co.companyName || co.name || "",
        listingTitle: listing.title || "", unitNumber: listing.unitNumber || "", propertyType: listing.propertyType || "",
        location: [listing.location, listing.town].filter(Boolean).join(", "),
        today: shortDate(Date.now()), dealNumber: deal.dealNumber || "",
        dealDate: shortDate(deal.dealDate), expectedClosingDate: shortDate(deal.expectedClosingDate),
        purchasePrice: money(purchasePrice), totalPayable: money(totalPayable),
      };
      const { before, after } = splitOnPaymentSchedule(tpl.body || SALE_AGREEMENT_DEFAULTS.body);
      const bodyBefore = fillSaleAgreementPlaceholders(before, vars);
      const bodyAfterTpl = fillSaleAgreementPlaceholders(after, vars);
      const extra = [
        deal.legalStatus?.status ? `Legal Status: ${fmtLabel(deal.legalStatus.status)}` : "",
        deal.notes ? `Additional Notes: ${deal.notes}` : "",
      ].filter(Boolean).join("\n\n");
      const bodyAfter = [bodyAfterTpl.trim(), extra].filter(Boolean).join("\n\n");

      printLegalDocument({
        win,
        company: co,
        docTitle: "Sale Agreement",
        docNumber: deal.dealNumber || "",
        date: deal.dealDate || Date.now(),
        recipient: {
          name: buyer.fullName || "—",
          lines: [
            buyer.buyerNumber ? `${T.saleBuyer} Ref: ${buyer.buyerNumber}` : "",
            buyer.phone, buyer.email,
            buyer.idNumber ? `ID / Passport: ${buyer.idNumber}` : "",
          ],
        },
        subject: `RE: SALE OF ${listing.title || listing.listingNumber || ""}${listing.unitNumber ? ` (${listing.unitNumber})` : ""}`,
        bodyBefore,
        table: {
          columns: [
            { label: "Item", value: (r) => r.label },
            { label: "Amount (KES)", align: "right", value: (r) => money(r.amount) },
          ],
          rows: [
            { label: "Property Purchase Price", amount: purchasePrice },
            ...charges.map((c) => ({ label: c.label, amount: c.amount })),
          ],
          totalRow: ["Total Amount Payable", `KES ${money(totalPayable)}`],
        },
        amountWords: { amount: totalPayable, currency: "KES" },
        bodyAfter,
        signatures: [
          { label: "For and on behalf of the Vendor:", name: co.companyName || co.name || "", role: "Authorised Officer" },
          { label: "Accepted and agreed by the Purchaser:", name: buyer.fullName || "", role: buyer.idNumber ? `ID/Passport: ${buyer.idNumber}` : "" },
          ...(agent ? [{ label: "Sales Agent:", name: agent.fullName || "", role: agent.agentNumber ? `Agent Ref: ${agent.agentNumber}` : "" }] : []),
        ],
        footerNote: `Status: ${fmtLabel(deal.status)}`,
      });
    });
  }, [currentCompany, saleSettings, T]);

  const selectedId = selected?._id;
  const isRowSelected = useCallback((row) => selectedId === row._id, [selectedId]);

  const renderDealActions = useCallback((row) => (
    <div className="inline-flex items-center gap-1">
      <button type="button" data-id={row._id} onClick={handlePrintSummary} title="Print Agreement Cover" className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
        <FaPrint className="text-[9px]" />
      </button>
      <button type="button" data-id={row._id} onClick={handlePrintSaleAgreement} title="Print Sale Agreement" className="border border-[#B7C9C0] bg-[#F1F6F3] px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#B7C9C0]/40">
        <FaFileAlt className="text-[9px]" />
      </button>
      <button type="button" data-id={row._id} onClick={handlePrintStatement} title="Statement of Account" className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
        <FaFileAlt className="text-[9px]" />
      </button>
      {row.status === "active" && (
        <>
          {isDepositOnly(row) ? (
            Number(row.balance) > 0 && (
              <button type="button" onClick={() => setConfirmingDeal(row)} title="Confirm deposit" className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">
                <FaCheckDouble className="text-[9px]" />
              </button>
            )
          ) : (
            <button type="button" onClick={() => setPayingDeal(row)} title="Record Payment" className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">
              <FaMoneyBillWave className="text-[9px]" />
            </button>
          )}
          <button type="button" onClick={() => openEdit(row)} title="Edit" className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
            <FaEdit className="text-[9px]" />
          </button>
          {!isDepositOnly(row) && (
            <button type="button" onClick={() => setClosingDeal(row)} title={`Close ${T.saleDeal}`} className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">
              <FaCheck className="text-[9px]" />
            </button>
          )}
          <button type="button" onClick={() => setCancellingDeal(row)} title={`Cancel ${T.saleDeal}`} className="border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-600 hover:bg-rose-100">
            <FaBan className="text-[9px]" />
          </button>
        </>
      )}
      {row.status === "cancelled" && (
        <button type="button" onClick={() => handleDelete(row)} disabled={!!actionKey} className="border border-red-200 bg-white px-2 py-0.5 text-[11px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50">
          <FaTimes className="text-[9px]" />
        </button>
      )}
    </div>
  ), [handlePrintSummary, handlePrintSaleAgreement, handlePrintStatement, openEdit, handleDelete, actionKey]);

  return (
    <PropertySaleShell>
      <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">

      {/* ── Filter bar ───────────────────────────────────────────────────── */}
      <SaleFilterBar
        onSubmit={applySearch}
        onReset={resetFilters}
        activeCount={[appliedSearch, statusFilter, agentFilt, buyerFilt, listingFilt, dateFrom, dateTo].filter(Boolean).length}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
            <ListToolbar.Button
              variant="outline"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["sale-deals", biz] })}
            >
              <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
            </ListToolbar.Button>
            <ListToolbar.Button icon={FaPlus} onClick={openCreate}>
              New {T.saleDeal}
            </ListToolbar.Button>
          </>
        }
      >
        <FilterSearch
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`${T.saleDeal} no. / property / ${T.saleBuyer.toLowerCase()}`}
        />
        <ListToolbar.Button icon={FaSearch} type="submit" variant="outline">
          Search
        </ListToolbar.Button>
        <AppSelect value={statusFilter} onChange={(v) => { setStatusFilter(v ?? ""); setPage(1); }} options={DEAL_STATUS_OPTIONS} placeholder="All Statuses" clearable compact />
        <AppSelect value={agentFilt} onChange={(v) => { setAgentFilt(v ?? ""); setPage(1); }} options={agentFilterOptions} placeholder={`All ${T.saleAgents}`} clearable compact searchable />
        <AppSelect value={buyerFilt} onChange={(v) => { setBuyerFilt(v ?? ""); setPage(1); }} options={buyerOptions} placeholder={`All ${T.saleBuyers}`} clearable compact searchable />
        <AppSelect value={listingFilt} onChange={(v) => { setListingFilt(v ?? ""); setPage(1); }} options={listingFilterOptions} placeholder={`All ${T.saleListings}`} clearable compact searchable />
        <FilterDateRange
          from={dateFrom} to={dateTo}
          onFromChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
          onToChange={(e) => { setDateTo(e.target.value); setPage(1); }}
        />
      </SaleFilterBar>

      {/* ── Table ────────────────────────────────────────────────────────── */}
      <div className={`flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm transition-all ${selected ? "mr-[364px]" : ""}`}>
        <MilikTable
          columns={dealCols}
          rows={deals}
          loading={loading}
          refreshing={isPlaceholderData}
          empty={`No ${T.saleDeals.toLowerCase()} found.`}
          minWidth={780}
          onRowClick={handleRowClick}
          isSelected={isRowSelected}
          renderRow={renderRow}
          renderActions={renderDealActions}
        />

        <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label={T.saleDeals.toLowerCase()} />
      </div>

      {selected && (
        <div className="absolute inset-0 z-[5]" onClick={() => setSelected(null)} />
      )}

      {/* ── Deal Detail Panel ─────────────────────────────────────────────── */}
      {liveSelected && (
        <div className="absolute right-0 top-0 bottom-0 w-full sm:w-[360px] flex flex-col bg-white border-l border-slate-200 shadow-xl overflow-hidden z-10">
          {/* Header */}
          <div className="flex-shrink-0 flex items-start justify-between gap-2 bg-[#0B3B2E] px-4 py-3 text-white">
            <div className="min-w-0">
              <div className="font-black text-sm leading-tight font-mono">{liveSelected.dealNumber}</div>
              <div className="flex items-center gap-2 mt-1">
                <StatusBadge status={liveSelected.status} map={DEAL_STATUS_MAP} />
                {liveDepositOnly && <span className="border border-white/40 px-1 py-px text-[9px] font-black uppercase tracking-wide text-white">Deposit only</span>}
                <span className="text-[10px] text-white/60">{fmtDate(liveSelected.dealDate)}</span>
              </div>
            </div>
            <button onClick={() => setSelected(null)} className="flex-shrink-0 p-1 text-white/70 hover:bg-white/10 hover:text-white"><FaTimes size={13} /></button>
          </div>

          {/* Buyer + Property */}
          <div className="flex-shrink-0 border-b border-slate-100 px-4 py-3 space-y-1.5 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <FaUser size={9} className="text-slate-400 flex-shrink-0" />
              <span className="font-semibold">{liveSelected.buyer?.fullName || "—"}</span>
              {liveSelected.buyer?.buyerNumber && <span className="text-slate-400 font-mono text-[10px]">{liveSelected.buyer.buyerNumber}</span>}
            </div>
            {liveSelected.buyer?.phone && <div className="pl-4 text-[10px] text-slate-500">{liveSelected.buyer.phone}</div>}
            <div className="flex items-center gap-2 text-slate-700 mt-1">
              <FaBuilding size={9} className="text-slate-400 flex-shrink-0" />
              <span className="font-semibold truncate">{liveSelected.listing?.title || "—"}</span>
            </div>
            {liveSelected.listing?.listingNumber && <div className="pl-4 text-[10px] font-mono text-slate-400">{liveSelected.listing.listingNumber}</div>}
            {liveSelected.agent && <div className="text-[10px] text-slate-500 pt-0.5">{T.saleAgent}: <span className="font-semibold text-slate-700">{liveSelected.agent.fullName}</span></div>}
            {usesAdvocates && liveSelected.advocate && <div className="text-[10px] text-slate-500 pt-0.5">{T.saleAdvocate}: <span className="font-semibold text-slate-700">{liveSelected.advocate.fullName}</span></div>}
            {!liveDepositOnly && liveSelected.paymentPlan && (
              <span className="mt-1 inline-block w-fit border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-slate-500">
                {PAYMENT_PLAN_LABEL[liveSelected.paymentPlan] || fmtLabel(liveSelected.paymentPlan)}
              </span>
            )}
          </div>

          {/* Financial summary */}
          <div className="flex-shrink-0 border-b border-slate-100">
            <div className="grid grid-cols-3 border-b border-slate-100">
              {(liveDepositOnly ? [
                { label: "Price", value: fmtKES(liveSelected.agreedPrice), cls: "text-slate-800" },
                { label: `Deposit ${liveSelected.depositPct ?? ""}%`, value: fmtKES(liveSelected.depositAmount || 0), cls: "text-slate-800" },
                { label: "To confirm", value: fmtKES(dealBalance(liveSelected)), cls: dealBalance(liveSelected) > 0 ? "text-rose-700" : "text-emerald-700" },
              ] : [
                { label: "Agreed", value: fmtKES(liveSelected.agreedPrice), cls: "text-slate-800" },
                { label: "Paid", value: fmtKES(liveSelected.totalPaid || 0), cls: "text-emerald-700" },
                { label: "Balance", value: fmtKES(dealBalance(liveSelected)), cls: dealBalance(liveSelected) > 0 ? "text-rose-700" : "text-emerald-700" },
              ]).map(({ label, value, cls }) => (
                <div key={label} className="px-3 py-2 text-center text-[10px] border-r border-slate-100 last:border-r-0">
                  <div className="font-black uppercase tracking-wide text-slate-400">{label}</div>
                  <div className={`mt-0.5 font-black text-xs ${cls}`}>{value}</div>
                </div>
              ))}
            </div>
            {liveSelected.unappliedCredit > 0 && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[10px]">
                <span className="font-bold text-amber-700">Unapplied / Advance Credit</span>
                <span className="font-mono font-black text-amber-700">{fmtKES(liveSelected.unappliedCredit)}</span>
              </div>
            )}
            {!liveDepositOnly && <div className="px-4 py-2">
              {(() => {
                const pct = collectedPct(liveSelected);
                return (
                  <div>
                    <div className="mb-1 flex justify-between text-[9px] text-slate-400"><span>Collected</span><span>{pct}%</span></div>
                    <div className="h-1.5 w-full bg-slate-100"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                  </div>
                );
              })()}
            </div>}
          </div>

          {/* Dates */}
          {(liveSelected.expectedClosingDate || liveSelected.actualClosingDate || liveSelected.titleTransferDate) && (
            <div className="flex-shrink-0 border-b border-slate-100 px-4 py-2 grid grid-cols-2 gap-1 text-[10px]">
              {liveSelected.expectedClosingDate && <div><span className="text-slate-400">Expected Close: </span><span className="font-semibold text-slate-700">{fmtDate(liveSelected.expectedClosingDate)}</span></div>}
              {liveSelected.actualClosingDate && <div><span className="text-slate-400">Closed: </span><span className="font-semibold text-emerald-700">{fmtDate(liveSelected.actualClosingDate)}</span></div>}
              {liveSelected.titleTransferDate && <div><span className="text-slate-400">Title Transfer: </span><span className="font-semibold text-slate-700">{fmtDate(liveSelected.titleTransferDate)}</span></div>}
            </div>
          )}

          {/* Legal Status — deliberately separate from the document-upload flag: the system must never
              infer "lawyer-confirmed" just because a reservation/deposit/upload happened. */}
          <div className="flex-shrink-0 border-b border-slate-100 px-4 py-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Legal Status</span>
              <button
                onClick={() => setLegalStatusDeal(liveSelected)}
                className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-[#F1F6F3] px-2 py-0.5 text-[9px] font-black uppercase text-[#0B3B2E] hover:bg-[#B7C9C0]/40"
              >
                Update
              </button>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${LEGAL_STATUS_BADGE[liveSelected.legalStatus?.status || "not_prepared"]}`}>
                {LEGAL_STATUS_LABEL[liveSelected.legalStatus?.status || "not_prepared"]}
              </span>
              {liveSelected.legalStatus?.lawFirm && <span className="text-[10px] text-slate-400">{liveSelected.legalStatus.lawFirm}</span>}
            </div>
            {liveSelected.legalStatus?.status === "signed_confirmed" && liveSelected.legalStatus?.confirmedAt && (
              <div className="mt-0.5 text-[10px] text-emerald-600">Confirmed {fmtDate(liveSelected.legalStatus.confirmedAt)}</div>
            )}
          </div>

          {liveDepositOnly ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <DepositPanel deal={liveSelected} ownerComm={dealOwnerComm} onChanged={refreshDepositDeal} />
            {dealComm && <DealCommissionBlock comm={dealComm} />}
          </div>
          ) : (<>
          {/* Payments */}
          <div className="flex-shrink-0 flex items-center justify-between border-b border-slate-100 px-4 py-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Payments</span>
            {liveSelected.status === "active" && (
              <button
                onClick={() => setPayingDeal(liveSelected)}
                className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100"
              >
                <FaMoneyBillWave size={8} /> Record
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
            {loadingDealPmts ? (
              <div className="py-6 text-center text-[10px] text-slate-400">Loading…</div>
            ) : dealPmts.length === 0 ? (
              <div className="py-6 text-center text-[10px] text-slate-400">No payments recorded yet.</div>
            ) : (
              <div className="divide-y divide-slate-50">
                {dealPmts.map((p) => (
                  <div key={p._id} className="flex items-center gap-2 px-4 py-2 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold text-[#0B3B2E]">{p.paymentNumber}</span>
                        <span className="border border-slate-200 bg-slate-50 px-1 py-0 text-[8px] font-bold uppercase text-slate-500">{(p.paymentType || "").replace(/_/g, " ")}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{fmtDate(p.paymentDate)} · {(p.paymentMethod || "").replace(/_/g, " ")}{p.reference ? ` · ${p.reference}` : ""}</div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <span className="font-black text-xs text-slate-900">{fmtKES(p.amount)}</span>
                      <button
                        onClick={() => printSaleDocument((win) => printPaymentReceiptById(p._id, { company: currentCompany, T, win }))}
                        className="border border-[#B7C9C0] bg-white p-0.5 text-[#0B3B2E] hover:bg-[#F1F6F3]"
                        title="Print Receipt"
                      >
                        <FaPrint size={8} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Invoices */}
            <div className="flex-shrink-0 flex items-center justify-between border-t border-slate-200 px-4 py-1.5 mt-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Invoices</span>
              {liveSelected.status === "active" && (
                <button
                  type="button"
                  disabled={creatingInvoice}
                  onClick={() => handleCreateInvoice(liveSelected)}
                  className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-[#F1F6F3] px-2 py-0.5 text-[9px] font-black uppercase text-[#0B3B2E] hover:bg-[#B7C9C0]/40 disabled:opacity-50"
                >
                  <FaFileInvoiceDollar size={8} /> {creatingInvoice ? "Generating…" : "New Invoice"}
                </button>
              )}
            </div>
            {loadingDealInvoices ? (
              <div className="py-3 text-center text-[10px] text-slate-400">Loading…</div>
            ) : dealInvoices.length === 0 ? (
              <div className="px-4 pb-3 text-[11px] text-slate-400">No invoices issued yet.</div>
            ) : (
              <div className="divide-y divide-slate-50">
                {dealInvoices.map((inv) => (
                  <div key={inv._id} className="flex items-center gap-2 px-4 py-2 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-[10px] font-bold text-[#0B3B2E]">{inv.invoiceNumber}</span>
                      <div className="text-[10px] text-slate-400 mt-0.5">{fmtDate(inv.issueDate || inv.createdAt)}</div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <span className="font-black text-xs text-slate-900">{fmtKES(inv.totalAmount)}</span>
                      <button
                        onClick={() => printSaleDocument((win) => printInvoiceById(inv._id, { company: currentCompany, T, win }))}
                        className="border border-[#B7C9C0] bg-white p-0.5 text-[#0B3B2E] hover:bg-[#F1F6F3]"
                        title="Print Invoice"
                      >
                        <FaPrint size={8} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Commission */}
            {dealComm && <DealCommissionBlock comm={dealComm} />}

            {/* Payment Schedule */}
            <div className="flex-shrink-0 flex items-center justify-between border-t border-slate-200 px-4 py-1.5 mt-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Payment Schedule</span>
              {liveSelected.status === "active" && (
                <button type="button" onClick={openScheduleBuilder} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-[#F1F6F3] px-2 py-0.5 text-[9px] font-black uppercase text-[#0B3B2E] hover:bg-[#B7C9C0]/40">
                  <FaCalendarAlt size={8} /> {dealSchedule.length > 0 ? "Edit" : "Set"} Schedule
                </button>
              )}
            </div>
            {dealSchedule.length === 0 ? (
              <div className="px-4 pb-3 text-[11px] text-slate-400">No schedule defined.</div>
            ) : (
              <div className="px-4 pb-3 space-y-1.5">
                {dealSchedule.map((item) => {
                  return (
                    <div key={item._id} className={`border px-3 py-2 text-xs ${
                      item.status === "paid"    ? "border-emerald-200 bg-emerald-50"
                      : item.status === "overdue" ? "border-rose-200 bg-rose-50"
                      : item.status === "waived"  ? "border-slate-200 bg-slate-50 opacity-60"
                      : "border-slate-200 bg-white"
                    }`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-black text-slate-900">#{item.installmentNumber} · {fmtKES(item.expectedAmount)}</div>
                          <div className="text-[10px] text-slate-500">{fmtDate(item.dueDate)} · {item.description || `Installment ${item.installmentNumber}`}</div>
                          {item.linkedPayment && (
                            <div className="text-[10px] text-emerald-700 mt-0.5">
                              <FaCheck className="inline mr-0.5" size={8} />
                              Linked: {item.linkedPayment.paymentNumber}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <span className={`border px-1 py-0.5 text-[8px] font-black uppercase ${
                            item.status === "paid" ? "border-emerald-300 text-emerald-700"
                            : item.status === "overdue" ? "border-rose-300 text-rose-700"
                            : item.status === "waived" ? "border-slate-300 text-slate-400"
                            : "border-slate-300 text-slate-500"
                          }`}>{item.status}</span>
                          {item.status !== "paid" && item.status !== "waived" && dealPmts.length > 0 && (
                            <button type="button" onClick={() => setLinkingInstallment(item)} className="inline-flex items-center gap-0.5 text-[9px] font-bold text-[#0B3B2E] hover:underline">
                              <FaLink size={7} /> Link
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </>)}

            {/* Documents */}
            <div className="flex-shrink-0 flex items-center justify-between border-t border-slate-200 px-4 py-1.5 mt-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Documents</span>
            </div>
            <div className="px-4 pb-3 space-y-1.5">
              {dealDocs.length === 0 && <div className="text-[10px] text-slate-400">No documents uploaded yet.</div>}
              {dealDocs.map((doc) => (
                <div key={doc._id} className="flex items-center gap-2 border border-slate-100 bg-slate-50 px-2 py-1.5">
                  <FaFileAlt size={10} className="text-slate-400 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-[11px] font-semibold text-slate-700">{doc.label || doc.originalName}</div>
                    <div className="text-[9px] text-slate-400">{doc.originalName} · {(doc.size / 1024).toFixed(0)} KB</div>
                  </div>
                  <a
                    href={`/uploads/sale-documents/${doc.filename}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="border border-[#B7C9C0] bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]"
                  >View</a>
                  <button
                    onClick={() => handleDeleteDoc(doc._id)}
                    className="border border-rose-200 bg-rose-50 p-0.5 text-[10px] text-rose-600 hover:bg-rose-100"
                  ><FaTrash size={8} /></button>
                </div>
              ))}
              {/* Upload form */}
              <DealDocUpload dealId={liveSelected._id} />
            </div>

          {/* Panel footer actions */}
          <div className="flex-shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-2 flex items-center gap-1.5">
            <button onClick={() => printSaleDocument((win) => printDealSummaryById(liveSelected._id, { company: currentCompany, T, win }))} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaPrint size={8} /> Agreement
            </button>
            <button onClick={() => printSaleDocument((win) => printDealStatementById(liveSelected._id, { company: currentCompany, T, win }))} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaFileAlt size={8} /> Statement
            </button>
            <button onClick={() => setBuyerStatementDeal(liveSelected)} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaFileAlt size={8} /> Statement of Account
            </button>
            {liveSelected.buyer?.phone && (
              <button onClick={() => setSmsTarget(liveSelected)} className="inline-flex items-center gap-1 border border-teal-200 bg-teal-50 px-2.5 py-1 text-[10px] font-bold text-teal-700 hover:bg-teal-100">
                <FaSms size={8} /> SMS {T.saleBuyer}
              </button>
            )}
            {liveSelected.buyer?.email && (
              <button onClick={() => setEmailTarget(liveSelected)} className="inline-flex items-center gap-1 border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-700 hover:bg-blue-100">
                <FaEnvelope size={8} /> Email {T.saleBuyer}
              </button>
            )}
            {liveSelected.status === "active" && (
              <>
                <button onClick={() => openEdit(liveSelected)} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
                  <FaEdit size={8} /> Edit
                </button>
                {!liveDepositOnly && (
                  <button
                    onClick={() => setClosingDeal(liveSelected)}
                    className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100"
                  >
                    <FaCheck size={8} /> Close
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      </div>{/* end relative wrapper */}

      {/* New / Edit Deal Modal */}
      {dealModal && (
        <DealFormModal
          editingId={dealModal.editingId}
          initial={dealModal.initial}
          saving={saving}
          listingFormOptions={listingFormOptions}
          buyerOptions={buyerOptions}
          agentFormOptions={agentFormOptions}
          agents={agents}
          advocateFormOptions={advocateFormOptions}
          saleSettings={saleSettings}
          onClose={() => setDealModal(null)}
          onSubmit={handleSave}
        />
      )}

      {/* Cancel Deal Modal */}
      {cancellingDeal && (
        <CancelDealModal deal={cancellingDeal} actionKey={actionKey} onClose={() => setCancellingDeal(null)} onConfirm={handleCancel} />
      )}

      {/* SMS Modal */}
      {smsTarget && (
        <CwSmsModal
          target={{ name: smsTarget.buyer?.fullName, phone: smsTarget.buyer?.phone }}
          context={smsTarget.dealNumber}
          defaultBody={`Dear ${smsTarget.buyer?.fullName || "Client"}, `}
          templates={[
            { label: "Payment Reminder", color: "amber",  body: `Dear ${smsTarget.buyer?.fullName || "Client"}, this is a friendly reminder that your next installment for ${T.saleDeal.toLowerCase()} ${smsTarget.dealNumber} is due. Kindly settle the outstanding balance to avoid delays. Contact us for assistance.` },
            { label: `${T.saleDeal} Update`,      color: "green",  body: `Dear ${smsTarget.buyer?.fullName || "Client"}, there is an update on your property purchase (${smsTarget.dealNumber}). Please contact us at your earliest convenience.` },
            { label: "Closing Notice",   color: "violet", body: `Dear ${smsTarget.buyer?.fullName || "Client"}, congratulations! Your property ${T.saleDeal.toLowerCase()} ${smsTarget.dealNumber} is ready for closing. Please contact us to schedule the final handover.` },
            { label: "Document Request", color: "slate",  body: `Dear ${smsTarget.buyer?.fullName || "Client"}, kindly submit the required documents for your property transaction (${smsTarget.dealNumber}) at your earliest convenience. Contact us for details.` },
          ]}
          onSend={handleSendSms}
          onClose={() => setSmsTarget(null)}
          sending={smsSending}
        />
      )}

      {/* Email Modal */}
      {emailTarget && (
        <DealEmailModal target={emailTarget} company={currentCompany} sending={emailSending} onSend={handleSendDealEmail} onClose={() => setEmailTarget(null)} />
      )}

      {/* Close Deal Modal */}
      {closingDeal && (
        <CloseDealModal deal={closingDeal} cashbookOptions={cashbookOptions} actionKey={actionKey} onClose={() => setClosingDeal(null)} onConfirm={handleClose} />
      )}

      {/* Record Payment Modal */}
      {confirmingDeal && (
        <ConfirmDepositModal
          deal={confirmingDeal}
          remaining={Number(confirmingDeal.balance) || 0}
          onClose={() => setConfirmingDeal(null)}
          onSaved={() => {
            setConfirmingDeal(null);
            return Promise.all([
              invalidate(),
              invalidateDeal(confirmingDeal._id),
              queryClient.invalidateQueries({ queryKey: ["sale-owner-commissions", biz] }),
              queryClient.invalidateQueries({ queryKey: ["sale-projects", biz] }),
              queryClient.invalidateQueries({ queryKey: ["sale-project", biz] }),
            ]);
          }}
        />
      )}

      {payingDeal && (
        <RecordPaymentModal deal={payingDeal} saving={payingSave} cashbookOptions={cashbookOptions} useAdvocates={Boolean(saleSettings?.useAdvocates)} advocateFormOptions={advocateFormOptions} onClose={() => setPayingDeal(null)} onSubmit={handleRecordPayment} />
      )}

      {/* Legal Status Modal */}
      {legalStatusDeal && (
        <LegalStatusModal deal={legalStatusDeal} saving={savingLegalStatus} onClose={() => setLegalStatusDeal(null)} onSubmit={handleUpdateLegalStatus} />
      )}

      {/* Buyer Statement of Account Modal */}
      {buyerStatementDeal && (
        <BuyerStatementModal deal={buyerStatementDeal} onClose={() => setBuyerStatementDeal(null)} />
      )}

      {/* Schedule Builder Modal */}
      {scheduleInitial && liveSelected && (
        <ScheduleBuilderModal initialItems={scheduleInitial} agreedPrice={liveSelected.agreedPrice} saving={scheduleSaving} onClose={() => setScheduleInitial(null)} onSave={handleSaveSchedule} />
      )}

      {/* Link Payment to Installment Modal */}
      {linkingInstallment && selected && (
        <Modal
          title="Link Payment to Installment"
          onClose={() => setLinkingInstallment(null)}
        >
          {dealPmts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">No confirmed payments to link.</div>
          ) : (
            <div className="space-y-2">
              <div className="mb-3 text-xs text-slate-500">Select the payment that fulfils installment #{linkingInstallment.installmentNumber}:</div>
              {dealPmts.map((p) => (
                <button
                  key={p._id}
                  type="button"
                  onClick={() => handleLinkPayment(linkingInstallment._id, p._id)}
                  disabled={!!linkingPaymentId}
                  className="w-full border border-slate-200 px-3 py-2.5 text-left hover:bg-[#F1F6F3] text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-black text-[#0B3B2E]">{p.paymentNumber}</span>
                    <span className="font-black text-slate-900">{fmtKES(p.amount)}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{fmtDate(p.paymentDate)} · {String(p.paymentMethod || "").replace(/_/g, " ")}</div>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </PropertySaleShell>
  );
};

export default SaleDeals;
