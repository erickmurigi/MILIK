import { todayISO } from "../../services/propertySaleApi";

// Shared between the plain "New Deal" form (SaleDeals.jsx) and "Convert Offer to Deal" (SaleOffers.jsx) —
// both let the same payment-plan-aware schedule preview be built at the same moment the deal itself is
// created, instead of a disconnected second visit to the Schedule tab afterward.
export const labelClass = "mb-1 block text-xs font-bold text-slate-900";
export const inputClass = "h-7 w-full border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// The four standard ways property is bought in Kenya — outright cash closes fast with no drawn-out
// timeline to project, so it's the one plan that doesn't ask for an Expected Closing Date at all.
export const PAYMENT_PLANS = ["cash", "installment", "mortgage", "off_plan"];
export const PAYMENT_PLAN_LABEL = { cash: "Cash (Outright)", installment: "Installment Plan", mortgage: "Mortgage / Bank Financing", off_plan: "Off-Plan (Pre-Construction)" };
export const PAYMENT_PLAN_OPTIONS = PAYMENT_PLANS.map((p) => ({ value: p, label: PAYMENT_PLAN_LABEL[p] }));

export const FREQUENCY_MONTHS = { monthly: 1, quarterly: 3 };
export const FREQUENCY_OPTIONS = [{ value: "monthly", label: "Monthly" }, { value: "quarterly", label: "Quarterly" }];
export const DEPOSIT_MODE_OPTIONS = [{ value: "percent", label: "%" }, { value: "flat", label: "KES" }];

// Ephemeral generator-input defaults — spread into any form's blank state. Never sent to the API as-is;
// the caller strips these before building its create/update payload (only the resulting scheduleRows,
// saved separately via setSchedule once the deal's id exists, actually persists).
export const blankScheduleGeneratorFields = {
  depositMode: "percent", depositValue: "", installmentCount: "", frequency: "monthly", firstInstallmentDate: "",
  scheduleRows: [],
};

// Deposit (due on the deal date) + N equal installments after it, due `frequency` months apart starting
// at firstInstallmentDate. Uses the same "target minus already allocated" incremental rounding math as
// WHT splits and tier releases elsewhere in this app, so the rows always sum to exactly agreedPrice —
// the last installment silently absorbs any stray cent instead of risking a mismatch setSchedule would reject.
// "YYYY-MM-DD" plus n months, kept inside the target month: 31 Jan + 1 month = 28/29 Feb, not 3 Mar
// (same rule as the server's take-on import)
export const addMonthsISO = (iso, n) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
};

export const generateScheduleRows = ({ agreedPrice, dealDate, depositMode, depositValue, installmentCount, frequency, firstInstallmentDate }) => {
  const price = Number(agreedPrice) || 0;
  const count = Math.max(0, Math.floor(Number(installmentCount) || 0));
  if (price <= 0 || count <= 0 || !firstInstallmentDate) return [];

  const deposit = round2(depositMode === "percent" ? (price * (Number(depositValue) || 0)) / 100 : Number(depositValue) || 0);
  const remaining = round2(price - deposit);
  if (remaining < 0) return [];

  const rows = [];
  if (deposit > 0) rows.push({ dueDate: dealDate || todayISO(), expectedAmount: deposit, description: "Deposit" });

  const monthsStep = FREQUENCY_MONTHS[frequency] || 1;
  let allocated = 0;
  for (let i = 1; i <= count; i++) {
    const target = round2(remaining * (i / count));
    const amount = round2(target - allocated);
    allocated = round2(allocated + amount);
    rows.push({ dueDate: addMonthsISO(firstInstallmentDate, monthsStep * (i - 1)), expectedAmount: amount, description: `Installment ${i}` });
  }
  return rows;
};
