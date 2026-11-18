import CurrencyInput from "../../components/common/CurrencyInput";
import { fmtKES } from "../../services/propertySaleApi";
import { computeAllocationState, distributeAmount, UNAPPLIED_CHARGE_TYPE, UNAPPLIED_LABEL } from "./paymentAllocation";

// Renders the editable "split this payment across obligations" block — shared by SaleDeals.jsx's and
// SalePayments.jsx's payment modals. The caller owns `allocations` state and gets edits back via
// `onChange`; it should read allocatedTotal/allocationMismatch from computeAllocationState (same
// import) for its own submit-guard and payload, rather than recomputing them separately.
export default function PaymentAllocationFields({ obligations, amount, allocations, onChange, inputClass }) {
  const { allocationRows, allocatedTotal, allocationMismatch } = computeAllocationState(amount, allocations, obligations);
  const unappliedRow = allocationRows.find((a) => a.chargeType === UNAPPLIED_CHARGE_TYPE);

  const setAllocationAmount = (chargeType, value) => {
    const rows = (allocations?.length ? allocations : distributeAmount(amount, obligations))
      .map((a) => (a.chargeType === chargeType ? { ...a, amount: value } : a));
    onChange(rows);
  };

  return (
    <div className="md:col-span-2 border border-slate-200 bg-slate-50 px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Allocate This Payment</span>
        <button type="button" onClick={() => onChange(distributeAmount(amount, obligations))} className="text-[10px] font-bold text-[#0B3B2E] hover:underline">
          Auto-fill
        </button>
      </div>
      <div className="space-y-1.5">
        {obligations.filter((o) => o.remaining > 0 || allocationRows.some((a) => a.chargeType === o.chargeType)).map((o) => {
          const row = allocationRows.find((a) => a.chargeType === o.chargeType);
          return (
            <div key={o.chargeType} className="flex items-center gap-2">
              <div className="w-32 shrink-0 text-[11px] font-bold text-slate-700">{o.label}</div>
              <div className="flex-1">
                <CurrencyInput value={row?.amount ?? ""} onChange={(e) => setAllocationAmount(o.chargeType, e.target.value)} inputClassName={inputClass} prefix="" placeholder="0" />
              </div>
              <div className="w-28 shrink-0 text-right text-[10px] text-slate-400">of {fmtKES(o.remaining)} left</div>
            </div>
          );
        })}
        {unappliedRow && Number(unappliedRow.amount) > 0.009 && (
          <div className="flex items-center gap-2 border-t border-dashed border-amber-300 pt-1.5">
            <div className="w-32 shrink-0 text-[11px] font-bold text-amber-700">{UNAPPLIED_LABEL}</div>
            <div className="flex-1 text-[10px] text-amber-700">Beyond what's currently owed — held as a credit on this deal.</div>
            <div className="w-28 shrink-0 text-right text-[11px] font-mono font-bold text-amber-700">{fmtKES(unappliedRow.amount)}</div>
          </div>
        )}
      </div>
      <div className={`mt-2 flex justify-between text-[10px] font-bold ${allocationMismatch ? "text-rose-600" : "text-slate-500"}`}>
        <span>Allocated: {fmtKES(allocatedTotal)}</span>
        <span>Payment: {fmtKES(amount)}</span>
      </div>
    </div>
  );
}
